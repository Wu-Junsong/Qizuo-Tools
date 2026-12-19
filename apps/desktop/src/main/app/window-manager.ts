import { app, BrowserWindow, screen, shell } from 'electron'
import type { WindowBounds } from '@qizuo/plugin-sdk'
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

export type WindowMeta = { kind: 'main' } | { kind: 'tool'; pluginId: string } | { kind: 'overlay' }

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
   * 加载覆盖层路由（截图框选 / 放大镜取色）。覆盖层渲染进程只能访问 OVERLAY 通道（见 ipc/guard.ts）。
   */
  createOverlayWindow(
    bounds: { x: number; y: number; width: number; height: number },
    route = '/overlay/screenshot'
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
      backgroundColor: '#000000',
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
