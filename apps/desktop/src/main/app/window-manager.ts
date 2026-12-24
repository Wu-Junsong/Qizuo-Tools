import { app, BrowserWindow, screen, shell } from 'electron'
import type { PermissionDialogPayload, WindowBounds } from '@qizuo/plugin-sdk'
import {
  CH,
  MSG,
  type PendingIntent,
  type PluginDescriptor,
  type Settings,
  type UsageState
} from '@qizuo/plugin-sdk'
import type { Logger } from '../shared/logger'
import type { SettingsStore } from '../services/settings-store'

export type WindowMeta =
  | { kind: 'main' }
  | { kind: 'tool'; pluginId: string }
  | { kind: 'overlay' }
  | { kind: 'permission' }

export interface WindowManagerDeps {
  settings: SettingsStore
  logger: Logger
  preloadPath: string
  rendererIndexPath: string
  devServerUrl: string | undefined
  isQuitting(): boolean
  notifyTrayHint(message: string): void
}

const DEFAULT_WIDTH = 1100
const DEFAULT_HEIGHT = 720
const MIN_WIDTH = 900
const MIN_HEIGHT = 600

export class WindowManager {
  private mainWindow: BrowserWindow | null = null
  private readonly metas = new Map<number, WindowMeta>()
  private readonly toolWindows = new Map<string, BrowserWindow>()
  /** 抓屏期间被临时隐藏的窗口（用于恢复） */
  private readonly captureHidden = new Map<number, BrowserWindow>()
  /** 权限确认弹窗会话：wcId → 弹窗载荷（渲染层经 PERMISSION_GET 取回展示） */
  private readonly permissionPayloads = new Map<number, PermissionDialogPayload>()
  /** 权限确认弹窗会话：wcId → 决策 resolve（窗口关闭时按「拒绝」兜底） */
  private readonly permissionResolvers = new Map<number, (value: 'allow' | 'deny') => void>()
  private readonly permissionWins = new Map<number, BrowserWindow>()
  /** 各权限窗口的内容高度（permissionResize 上报值），拖动时用于强制恢复尺寸 */
  private readonly permissionSizes = new Map<number, number>()
  private rendererReady = false
  private pendingIntent: PendingIntent | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: WindowManagerDeps) {}

  metaFor(webContentsId: number): WindowMeta | null {
    return this.metas.get(webContentsId) ?? null
  }

  getMainWindow(): BrowserWindow | null {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) return this.mainWindow
    return null
  }

  aliveWindows(): BrowserWindow[] {
    return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
  }

  createMainWindow(opts: { show?: boolean; initialRoute?: string } = {}): BrowserWindow {
    const existing = this.getMainWindow()
    if (existing) return existing
    const { settings } = this.deps
    const bounds = this.validateBounds(settings.get().windowBounds)
    const isMac = process.platform === 'darwin'
    const win = new BrowserWindow({
      width: bounds.w,
      height: bounds.h,
      ...(bounds.x !== undefined && bounds.y !== undefined ? { x: bounds.x, y: bounds.y } : {}),
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      show: false,
      backgroundColor: '#F5F5F7',
      autoHideMenuBar: true,
      title: 'Qizuo 工具箱',
      ...(isMac
        ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 14 } }
        : { frame: false }),
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false
      }
    })
    const wcId = win.webContents.id
    this.mainWindow = win
    this.metas.set(wcId, { kind: 'main' })
    if (bounds.maximized) win.maximize()

    win.once('ready-to-show', () => {
      if (opts.show !== false && !win.isDestroyed()) {
        win.show()
        win.focus()
      }
    })

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })

    win.on('close', (event) => {
      if (!this.deps.isQuitting() && process.platform === 'win32' && this.deps.settings.get().closeToTray) {
        event.preventDefault()
        win.hide()
        this.maybeShowTrayHint()
        return
      }
      this.saveBounds(win)
    })

    win.on('closed', () => {
      // 注意：closed 之后访问 win.webContents 会抛 "Object has been destroyed"，必须用创建时保存的 id
      this.metas.delete(wcId)
      if (this.mainWindow === win) this.mainWindow = null
      this.rendererReady = false
      if (this.saveTimer) {
        clearTimeout(this.saveTimer)
        this.saveTimer = null
      }
    })

    const schedule = (): void => this.scheduleSaveBounds(win)
    win.on('resize', schedule)
    win.on('move', schedule)
    win.on('maximize', () => {
      schedule()
      this.pushMaximized(win, true)
    })
    win.on('unmaximize', () => {
      schedule()
      this.pushMaximized(win, false)
    })

    this.loadRenderer(win, opts.initialRoute)
    return win
  }

  /**
   * 打开（或聚焦已有的）独立工具窗口：
   * 同一插件只保留一个窗口；窗口 meta 绑定 pluginId（权限解析以它为准，忽略载荷）。
   */
  openToolWindow(pluginId: string, title: string): { windowId?: number } {
    const existing = this.toolWindows.get(pluginId)
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore()
      if (!existing.isVisible()) existing.show()
      existing.focus()
      return { windowId: existing.id }
    }
    const isMac = process.platform === 'darwin'
    const win = new BrowserWindow({
      width: 980,
      height: 700,
      minWidth: 760,
      minHeight: 520,
      show: false,
      center: true,
      backgroundColor: '#F5F5F7',
      autoHideMenuBar: true,
      title,
      ...(isMac
        ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 14 } }
        : { frame: false }),
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false
      }
    })
    const wcId = win.webContents.id
    this.toolWindows.set(pluginId, win)
    this.metas.set(wcId, { kind: 'tool', pluginId })

    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.show()
        win.focus()
      }
    })
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    win.on('maximize', () => this.pushMaximized(win, true))
    win.on('unmaximize', () => this.pushMaximized(win, false))
    win.on('closed', () => {
      // closed 之后不能再访问 win.webContents（会抛 Object has been destroyed）
      this.metas.delete(wcId)
      if (this.toolWindows.get(pluginId) === win) this.toolWindows.delete(pluginId)
    })

    this.loadRenderer(win, `/tools/${pluginId}?window=1`)
    return { windowId: win.id }
  }

  /** 关闭某插件的独立窗口（停用/取消信任时调用） */
  closeToolWindow(pluginId: string): void {
    const win = this.toolWindows.get(pluginId)
    if (win && !win.isDestroyed()) win.close()
  }

  /**
   * 创建截图覆盖窗口：无边框、置顶（screen-saver 级）、恰好铺满指定显示器，
   * 加载覆盖层路由（截图框选 / 放大镜取色 / 录制区域选择）。
   * 覆盖层渲染进程只能访问 OVERLAY / RECORD_REGION 通道（见 ipc/guard.ts）。
   * opts.transparent：透明窗体（录制区域选择要透出真实屏幕）。注意 Windows 上
   * transparent 窗体不能设 backgroundColor（会变不透明白底），见 docs/踩坑记录.md。
   */
  createOverlayWindow(
    bounds: { x: number; y: number; width: number; height: number },
    route = '/overlay/screenshot',
    opts: { transparent?: boolean } = {}
  ): BrowserWindow {
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      show: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      hasShadow: false,
      // 透明窗体不能显式设 backgroundColor，透明度交给渲染层 CSS
      ...(opts.transparent ? { transparent: true } : { backgroundColor: '#000000' }),
      alwaysOnTop: true,
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        backgroundThrottling: false
      }
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    const wcId = win.webContents.id
    this.metas.set(wcId, { kind: 'overlay' })
    win.on('closed', () => {
      this.metas.delete(wcId)
    })
    this.loadRenderer(win, route)
    return win
  }

  /**
   * 创建日历吸附胶囊窗口：透明、无边框、不进任务栏、**悬浮置顶**（floating 级，
   * 高于普通窗口低于全屏应用——胶囊要随时可点，这是它与桌面挂件方案的本质区别，
   * 也彻底避开了 Win+D 抬桌面层导致挂件被盖的死角，见 docs/踩坑记录.md）。
   * meta 复用 kind='overlay'：走同一份通道白名单（CALENDAR_MOVE / CALENDAR_MODE
   * 已加入 OVERLAY_ALLOWED）。
   * 透明窗体不能设 backgroundColor（Windows 上会变不透明白底，见 docs/踩坑记录.md）。
   * 不用 Acrylic：胶囊/面板是深色半透明卡片，且磨砂须按窗口矩形铺满（胶囊形态不需要）。
   */
  createCapsuleWindow(
    bounds: { x: number; y: number; width: number; height: number },
    route = '/overlay/desktop-calendar'
  ): BrowserWindow {
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      show: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: true,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        backgroundThrottling: false
      }
    })
    const wcId = win.webContents.id
    this.metas.set(wcId, { kind: 'overlay' })
    win.on('closed', () => {
      this.metas.delete(wcId)
    })
    this.loadRenderer(win, route)
    return win
  }

  /**
   * 创建权限确认小窗口：无边框、不可缩放、约 460×300，模态挂到主窗口
   * （Windows 上模态 = 决策完成前禁用主窗口；主窗口不存在时退化为普通置顶小窗）。
   * 渲染层只能访问 PERMISSION 两个通道（见 ipc/guard.ts）。
   * 返回窗口与决策 Promise：决策由 permission:answer 通道写入；
   * 窗口关闭 / Alt+F4 / destroy 一律按「拒绝」兜底，绝不默认允许。
   */
  createPermissionWindow(payload: PermissionDialogPayload): {
    window: BrowserWindow
    decision: Promise<'allow' | 'deny'>
  } {
    const parent = this.getMainWindow()
    // 窗口按卡片内容自适应：宽度固定 460，高度初值随意，渲染层渲染完载荷后
    // 经 PERMISSION_RESIZE 上报内容高度收紧（内容直接占满窗体，无阴影无留白）
    const win = new BrowserWindow({
      width: 460,
      height: 240,
      frame: false,
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      // 卡片自带 CSS 阴影，窗体级别不再叠加系统阴影（否则全窗尺寸下会露出方框边影）
      hasShadow: false,
      // 透明窗体：卡片之外全透明，视觉上是一张悬浮小卡（渲染层 body 需配套透明底）。
      // 注意：Windows 上 transparent 窗体不能显式设 backgroundColor（即使 '#00000000'），
      // 设了整窗会变不透明白底 —— 踩坑记录见 docs/踩坑记录.md
      transparent: true,
      // movable 必须为 true：标题栏的 -webkit-app-region 拖拽依赖它（渲染层只放开标题栏区域）
      movable: true,
      ...(parent ? { parent, modal: true } : {}),
      alwaysOnTop: true,
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        backgroundThrottling: false
      }
    })
    // floating 级置顶即可：压过普通窗口但不压截图覆盖层（screen-saver）
    win.setAlwaysOnTop(true, 'floating')
    const wcId = win.webContents.id
    this.metas.set(wcId, { kind: 'permission' })
    this.permissionPayloads.set(wcId, payload)
    const decision = new Promise<'allow' | 'deny'>((resolve) => {
      this.permissionResolvers.set(wcId, resolve)
    })

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return
      if (parent && !parent.isDestroyed()) {
        // 吸附主窗：居中悬浮，主窗口移动/缩放时跟随重定位
        const follow = (): void => this.centerOnParent(win, parent)
        follow()
        parent.on('move', follow)
        parent.on('resize', follow)
        win.once('closed', () => {
          parent.off('move', follow)
          parent.off('resize', follow)
        })
      }
      win.show()
      win.focus()
    })
    win.on('closed', () => {
      // 注意：closed 之后访问 win.webContents 会抛 "Object has been destroyed"，必须用创建时保存的 id
      this.metas.delete(wcId)
      this.permissionPayloads.delete(wcId)
      this.permissionWins.delete(wcId)
      this.permissionSizes.delete(wcId)
      const resolve = this.permissionResolvers.get(wcId)
      this.permissionResolvers.delete(wcId)
      // 关窗即拒绝：Esc / Alt+F4 / 系统强制关闭都不该被解读成允许
      if (resolve) resolve('deny')
    })
    this.permissionWins.set(wcId, win)
    this.loadRenderer(win, '/overlay/permission')
    return { window: win, decision }
  }

  /** 权限窗口渲染层取弹窗内容；窗口不在会话中（竞态）时返回 null（渲染层据此按「拒绝」兜底） */
  permissionGetFor(webContentsId: number): PermissionDialogPayload | null {
    return this.permissionPayloads.get(webContentsId) ?? null
  }

  /** 权限窗口渲染层提交决策：解析等待中的 Promise（窗口由调用方 finally 销毁） */
  permissionAnswer(webContentsId: number, decision: 'allow' | 'deny'): void {
    const resolve = this.permissionResolvers.get(webContentsId)
    if (!resolve) return
    this.permissionResolvers.delete(webContentsId)
    this.permissionPayloads.delete(webContentsId)
    resolve(decision)
  }

  /** 内容自适应高度：渲染层量出卡片高度后收紧窗口（限幅防溢出），并重新居中到主窗口 */
  permissionResize(webContentsId: number, height: number): void {
    const win = this.permissionWins.get(webContentsId)
    if (!win || win.isDestroyed()) return
    const h = Math.min(Math.max(120, Math.round(height)), 1200)
    this.permissionSizes.set(webContentsId, h)
    win.setContentSize(460, h)
    this.centerOnParent(win, this.getMainWindow())
  }

  /** 手动拖拽移动（透明窗体上 -webkit-app-region 失效）：按渲染层上报的位移增量移动。
   *  跨 DPI 显示器拖动时系统会重算窗口尺寸导致「变形」，这里连位置带尺寸一起强制回写。 */
  permissionMove(webContentsId: number, dx: number, dy: number): void {
    const win = this.permissionWins.get(webContentsId)
    if (!win || win.isDestroyed()) return
    const [x = 0, y = 0] = win.getPosition()
    const [w = 460] = win.getContentSize()
    const h = this.permissionSizes.get(webContentsId) ?? win.getContentSize()[1] ?? 240
    win.setBounds({ x: x + Math.round(dx), y: y + Math.round(dy), width: w, height: h })
  }

  /** 把小窗口居中定位到 parent 的可视范围内 */
  private centerOnParent(win: BrowserWindow, parent?: BrowserWindow | null): void {
    if (!parent || parent.isDestroyed() || win.isDestroyed()) return
    const b = parent.getBounds()
    const [w = 0, h = 0] = win.getContentSize()
    win.setPosition(Math.round(b.x + (b.width - w) / 2), Math.round(b.y + (b.height - h) / 2))
  }

  /** 退出前关闭全部独立工具窗口 */
  closeAllToolWindows(): void {
    for (const win of [...this.toolWindows.values()]) {
      if (!win.isDestroyed()) win.close()
    }
  }

  /**
   * 临时隐藏所有可见窗口（供屏幕抓取使用）。
   *
   * Chromium 的 EyeDropper 在 Electron 里只能取到当前 web contents 覆盖的区域，
   * 而 desktopCapturer 抓屏会把本应用窗口一起拍进去 —— 窗口外的桌面被自己的界面挡住。
   * 隐藏窗口后抓到的就是纯桌面 + 其他应用，取色范围才真正覆盖屏幕外部。
   */
  hideWindowsForCapture(): void {
    for (const win of this.aliveWindows()) {
      if (!win.isVisible()) continue
      if (this.captureHidden.has(win.id)) continue
      this.captureHidden.set(win.id, win)
      win.hide()
    }
  }

  /**
   * 恢复被 hideWindowsForCapture 隐藏的窗口。
   * focusWindowId 指定重新聚焦的窗口（通常是发起抓屏的那个），
   * 找不到时退回到最后一个被恢复的窗口。
   */
  restoreWindowsAfterCapture(focusWindowId?: number): void {
    const restored: BrowserWindow[] = []
    for (const [id, win] of [...this.captureHidden]) {
      this.captureHidden.delete(id)
      if (win.isDestroyed()) continue
      win.show()
      restored.push(win)
    }
    // 抓屏期间窗口失焦，恢复后重新聚焦，保证交互连贯
    const preferred =
      (focusWindowId !== undefined ? restored.find((w) => w.id === focusWindowId) : undefined) ??
      restored[restored.length - 1]
    if (preferred && !preferred.isDestroyed() && preferred.isVisible()) preferred.focus()
  }

  private loadRenderer(win: BrowserWindow, initialRoute?: string): void {
    const route = initialRoute && initialRoute.startsWith('/') ? initialRoute : undefined
    if (this.deps.devServerUrl) {
      const url = route ? `${this.deps.devServerUrl}#${route}` : this.deps.devServerUrl
      void win.loadURL(url)
    } else if (route) {
      void win.loadFile(this.deps.rendererIndexPath, { hash: route })
    } else {
      void win.loadFile(this.deps.rendererIndexPath)
    }
  }

  private maybeShowTrayHint(): void {
    const s = this.deps.settings.get()
    if (s.trayHintShown) return
    this.deps.settings.patchInternal({ trayHintShown: true })
    this.deps.notifyTrayHint(MSG.TRAY_MINIMIZED_HINT)
  }

  /** 统一入口：窗口不存在→创建；最小化→还原；隐藏→显示并聚焦 */
  showAndFocus(): void {
    const existing = this.getMainWindow()
    if (!existing) {
      this.createMainWindow({ show: true })
      return
    }
    if (existing.isMinimized()) existing.restore()
    if (!existing.isVisible()) existing.show()
    existing.focus()
    if (process.platform === 'darwin') app.focus({ steal: true })
  }

  /** 全局快捷键：未显示/未聚焦时唤到前台，已在最前时隐藏 */
  toggleMainWindow(): 'shown' | 'hidden' {
    const existing = this.getMainWindow()
    if (existing && existing.isVisible() && existing.isFocused() && process.platform !== 'darwin') {
      existing.hide()
      return 'hidden'
    }
    this.showAndFocus()
    return 'shown'
  }

  markRendererReady(): void {
    this.rendererReady = true
  }

  takePendingIntent(): PendingIntent | null {
    const intent = this.pendingIntent
    this.pendingIntent = null
    return intent
  }

  /** 窗口未 ready 时暂存意图（单槽，后来的覆盖前者），否则立即派发 */
  deliverOrQueue(intent: PendingIntent): void {
    if (this.rendererReady && this.getMainWindow()) {
      this.dispatchIntent(intent)
      return
    }
    this.pendingIntent = intent
  }

  private dispatchIntent(intent: PendingIntent): void {
    const win = this.getMainWindow()
    if (!win) return
    if (intent.type === 'openSearch') {
      win.webContents.send(CH.SEARCH_OPEN)
    } else {
      win.webContents.send(CH.NAVIGATE, { to: intent.to })
    }
  }

  sendToast(message: string, kind: 'info' | 'success' | 'error' = 'info'): void {
    const win = this.getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(CH.TOAST, { message, kind })
  }

  sendSoundPlay(): void {
    const windows = this.aliveWindows()
    if (windows.length === 0) {
      if (process.platform === 'darwin') shell.beep()
      return
    }
    for (const win of windows) {
      if (!win.isDestroyed()) win.webContents.send(CH.SOUND_PLAY, { kind: 'notify' })
    }
  }

  broadcastPluginsChanged(plugins: PluginDescriptor[]): void {
    for (const win of this.aliveWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CH.PLUGINS_CHANGED, plugins)
    }
  }

  broadcastSettingsChanged(settings: Settings): void {
    for (const win of this.aliveWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CH.SETTINGS_CHANGED, settings)
    }
  }

  /**
   * 收藏/最近使用变更广播到所有窗口。
   * 主窗口与独立工具窗口是不同的渲染进程，各自持有一份 Pinia store，
   * 不广播的话「独立窗口点收藏 → 主窗口收藏列表看不到」。
   */
  broadcastUsageChanged(usage: UsageState): void {
    for (const win of this.aliveWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CH.USAGE_CHANGED, usage)
    }
  }

  /** 窗口最大化/还原状态变化时通知渲染层，供自定义标题栏切换「最大化/还原」图标 */
  private pushMaximized(win: BrowserWindow, maximized: boolean): void {
    if (win.isDestroyed()) return
    win.webContents.send(CH.WINDOW_MAXIMIZED_CHANGED, maximized)
  }

  private validateBounds(bounds: WindowBounds): WindowBounds {
    const w = Math.max(MIN_WIDTH, Number.isFinite(bounds.w) ? bounds.w : DEFAULT_WIDTH)
    const h = Math.max(MIN_HEIGHT, Number.isFinite(bounds.h) ? bounds.h : DEFAULT_HEIGHT)
    if (bounds.x === undefined || bounds.y === undefined) {
      return { w, h, maximized: false }
    }
    const displays = screen.getAllDisplays()
    const visible = displays.some((d) => {
      const area = d.workArea
      return (
        bounds.x !== undefined &&
        bounds.y !== undefined &&
        bounds.x < area.x + area.width - 80 &&
        bounds.x + w > area.x + 80 &&
        bounds.y >= area.y - 20 &&
        bounds.y < area.y + area.height - 80
      )
    })
    if (!visible) return { w, h, maximized: false }
    return { x: bounds.x, y: bounds.y, w, h, maximized: bounds.maximized }
  }

  private scheduleSaveBounds(win: BrowserWindow): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveBounds(win)
    }, 400)
  }

  private saveBounds(win: BrowserWindow): void {
    if (win.isDestroyed()) return
    // 退出流程里 before-quit 已经关掉了数据库，此时再写设置会抛
    // "database is not open"（脚本化退出、托盘退出都会命中）
    if (this.deps.isQuitting()) return
    const maximized = win.isMaximized()
    const b = maximized ? win.getNormalBounds() : win.getBounds()
    this.deps.settings.patchInternal({
      windowBounds: { x: b.x, y: b.y, w: b.width, h: b.height, maximized }
    })
  }
}
