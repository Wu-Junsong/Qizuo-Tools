import { app, dialog, Notification, shell } from 'electron'
import { join } from 'node:path'
import { MSG, resolveToolOpenMode, type PlatformKey } from '@qizuo/plugin-sdk'
import { BUILTIN_MANIFESTS } from '../../shared/builtin-manifests'
import { closeDatabase, openAppDatabase } from '../db/database'
import { MigrationError } from '../db/migrations'
import { createLogger, type Logger } from '../shared/logger'
import { databasePath, guidePath, logsDir, mcpCliPath, migrateLegacyData, resolveDataDir, resourcePath } from '../shared/paths'
import { SettingsRepo } from '../repositories/settings-repo'
import { PluginsRepo } from '../repositories/plugins-repo'
import { UsageRepo } from '../repositories/usage-repo'
import { KvRepo } from '../repositories/kv-repo'
import { PermissionsRepo } from '../repositories/permissions-repo'
import { AuthRecordsRepo } from '../repositories/auth-records-repo'
import { SettingsStore } from '../services/settings-store'
import { UsageService } from '../services/usage-service'
import { NoticeService } from '../services/notice-service'
import { PluginRegistry } from '../services/plugin-registry'
import { PluginStorage } from '../services/plugin-storage'
import { PermissionService, type PermissionConfirmRequest } from '../services/permission-service'
import { ShortcutService } from '../services/shortcut-service'
import { AutostartService, isSilentStart } from '../services/autostart-service'
import { NotificationService } from '../services/notification-service'
import { TrayService } from '../services/tray-service'
import { PluginInstaller } from '../services/plugin-installer'
import { LanTransferService } from '../services/lan-transfer-service'
import { ScreenshotOverlayService } from '../services/screenshot-overlay'
import { RecordRegionOverlayService } from '../services/record-region-overlay'
import { RecordFrameService } from '../services/record-frame-service'
import { RecordWriteService } from '../services/record-write-service'
import { DesktopCalendarService } from '../services/desktop-calendar-service'
import { CapabilityDispatcher } from '../capabilities'
import { createElectronCapabilityHandlers } from '../capabilities/electron-handlers'
import { McpService } from '../mcp/service'
import { registerAllIpc } from '../ipc'
import { getRuntime, setRuntime, type Runtime } from '../runtime'
import { WindowManager } from './window-manager'
import { installCsp } from './csp'
import { bindNativeTheme } from './theme'
import { installAppMenu } from './menu'
import { installPluginProtocol } from './protocol'

let quitting = false
let cleanedUp = false

async function openGuideFile(logger: Logger): Promise<void> {
  try {
    const error = await shell.openPath(guidePath())
    if (error) logger.warn('guide-open-failed', error)
  } catch (err) {
    logger.warn('guide-open-failed', err)
  }
}

async function start(): Promise<void> {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.qizuo.toolbox')
  }
  // 数据目录：安装目录/data（开发时 apps/desktop/data）；安装目录不可写才回退 AppData
  const { dir: userDataDir, legacyDir, usedFallback } = resolveDataDir()
  const dbPath = databasePath(userDataDir)
  const logger = createLogger(logsDir(userDataDir), !app.isPackaged)
  if (usedFallback) {
    logger.warn('data-dir-fallback', '安装目录不可写，已回退到系统用户数据目录')
  }
  migrateLegacyData(userDataDir, legacyDir, (detail) => logger.info('data-dir', detail))
  const platform: PlatformKey = process.platform === 'darwin' ? 'darwin' : 'win32'

  // 1) 打开数据库（含损坏恢复与迁移前备份）
  let opened: Awaited<ReturnType<typeof openAppDatabase>>
  try {
    opened = await openAppDatabase({ dbPath, log: (event, detail) => logger.info(event, detail) })
  } catch (err) {
    if (err instanceof MigrationError) {
      const text = MSG.DB_MIGRATE_FAILED.replace('{file}', err.backupFile ?? '（无备份路径）')
      logger.error('db-migrate-failed', err.message)
      dialog.showErrorBox('Qizuo 工具箱', text)
    } else {
      logger.error('db-open-failed', err)
      dialog.showErrorBox('Qizuo 工具箱', '本地数据库打开失败，应用无法启动')
    }
    app.quit()
    return
  }
  const { db, recovered, corruptBackupFile } = opened

  // 2) 基础服务
  const settings = new SettingsStore(new SettingsRepo(db))
  const usage = new UsageService(new UsageRepo(db))
  const notices = new NoticeService(settings)
  const pluginsRepo = new PluginsRepo(db)
  const permissionsRepo = new PermissionsRepo(db)
  const authRecordsRepo = new AuthRecordsRepo(db)

  if (recovered && corruptBackupFile) {
    logger.warn('db-recovered', corruptBackupFile)
    notices.recordDbRecovered(corruptBackupFile)
  }
  // 升级判定：版本变化写入 upgraded 一次性提示（首次安装不提示）
  notices.checkUpgrade(app.getVersion())

  // 3) 插件 / 权限 / 能力
  const registry = new PluginRegistry({ builtinManifests: BUILTIN_MANIFESTS, pluginsRepo, platform, userDataDir })
  const storage = new PluginStorage({ db, kv: new KvRepo(db) })
  const installer = new PluginInstaller({ db, pluginsRepo, registry, userDataDir, platform, logger })

  const windows = new WindowManager({
    settings,
    logger,
    preloadPath: join(__dirname, '../preload/index.js'),
    rendererIndexPath: join(__dirname, '../renderer/index.html'),
    devServerUrl: process.env.ELECTRON_RENDERER_URL,
    isQuitting: () => quitting,
    notifyTrayHint: (message) => {
      windows.sendToast(message, 'info')
      try {
        const hint = new Notification({ title: 'Qizuo 工具箱', body: message, silent: true })
        hint.show()
      } catch {
        // 系统通知不可用时仅保留应用内 Toast
      }
    }
  })

  // 权限确认弹窗（自定义小窗口替代原生 dialog）：
  // 串行队列 —— 同一时刻只允许一个权限窗口等待决策，并发请求按创建顺序排队
  let permissionQueue: Promise<unknown> = Promise.resolve()
  const confirmWithDialog = async (req: PermissionConfirmRequest): Promise<'allow' | 'deny'> => {
    const { window, decision } = windows.createPermissionWindow(req)
    try {
      return await decision
    } finally {
      // 决策已出（或窗口已被关闭）：立即销毁回收；不用 close，避免误触「隐藏到托盘」等拦截逻辑
      if (!window.isDestroyed()) window.destroy()
    }
  }

  const permissions = new PermissionService({
    findManifest: (id) => registry.getManifest(id),
    permissions: permissionsRepo,
    authRecords: authRecordsRepo,
    confirm: (req) => {
      // 排在前一个权限窗口之后：前一个出结果（或失败）才轮到下一个创建窗口
      const task = permissionQueue.then(() => confirmWithDialog(req))
      // 队列吞掉失败：单个窗口异常不阻断后续排队（confirmWithDialog 内部已兜底拒绝）
      permissionQueue = task.then(() => undefined, () => undefined)
      return task
    }
  })

  const notifications = new NotificationService({
    settings,
    logger,
    factory: (opts) => {
      const n = new Notification({
        title: opts.title,
        ...(opts.body !== undefined ? { body: opts.body } : {}),
        silent: true
      })
      return {
        on: (event, listener) => {
          if (event === 'click') n.on('click', listener)
          else n.on('close', listener)
        },
        show: () => n.show()
      }
    },
    onSound: () => windows.sendSoundPlay(),
    onFocus: () => windows.showAndFocus()
  })

  // MCP：注册「声明支持 MCP」的插件工具，并管理外部 MCP server
  // （必须早于 capabilities 创建——插件的 mcp 能力要用它转发到外部 server）
  const mcp = new McpService({
    registry,
    settings,
    storage,
    logger,
    userDataDir,
    commandInfo: { command: 'node', args: [mcpCliPath()] }
  })
  await mcp.init()

  // 局域网共享 / 直传服务（插件通过 lan 能力使用）
  const lanTransfer = new LanTransferService({
    defaultSaveDir: join(userDataDir, 'lan-receive'),
    version: app.getVersion(),
    log: (event, detail) => logger.info(event, detail)
  })

  // 微信式交互截图：全屏覆盖层框选（screenColor.capture）
  const screenshotOverlay = new ScreenshotOverlayService({ windows, logger })

  // 屏幕录制：区域选择覆盖窗 + 分块落盘会话（内置工具专用通道，见 ipc/record.ipc.ts）
  const recordRegion = new RecordRegionOverlayService({ windows, logger })
  const recordWrite = new RecordWriteService({ logger })
  const recordFrame = new RecordFrameService({ logger })

  // 桌面日历小组件：透明窗钉在桌面图标层之上、普通窗口之下（CALENDAR_* 专用通道）
  const desktopCalendar = new DesktopCalendarService({ windows, logger })

  const capabilities = new CapabilityDispatcher({
    permissions,
    storage,
    handlers: createElectronCapabilityHandlers({
      logger,
      notify: (input) => notifications.notify(input),
      // 抓屏前隐藏本应用窗口，取色才能覆盖窗口之外的桌面
      hideWindows: () => windows.hideWindowsForCapture(),
      showWindows: (focusWindowId) => windows.restoreWindowsAfterCapture(focusWindowId),
      screenshotOverlay,
      // 插件通过 mcp 能力调用外部 MCP server
      mcp: {
        listServers: async () => mcp.listServers(),
        callTool: (request) => mcp.callExternal(request)
      },
      lan: lanTransfer
    })
  })

  const shortcuts = new ShortcutService(settings)
  const autostart = new AutostartService(logger)

  const tray = new TrayService({
    iconPath: resourcePath('tray', platform === 'darwin' ? 'trayTemplate.png' : 'tray.ico'),
    isMac: platform === 'darwin',
    logger,
    callbacks: {
      open: () => windows.showAndFocus(),
      toggle: () => {
        windows.toggleMainWindow()
      },
      search: () => {
        windows.showAndFocus()
        windows.deliverOrQueue({ type: 'openSearch' })
      },
      settings: () => {
        windows.showAndFocus()
        windows.deliverOrQueue({ type: 'navigate', to: '/settings' })
      },
      quit: () => {
        quitting = true
        app.quit()
      }
    }
  })

  const runtime: Runtime = {
    db,
    dbPath,
    userDataDir,
    logger,
    settings,
    usage,
    notices,
    pluginsRepo,
    permissionsRepo,
    authRecordsRepo,
    registry,
    installer,
    storage,
    permissions,
    capabilities,
    shortcuts,
    autostart,
    notifications,
    windows,
    tray,
    mcp,
    screenshotOverlay,
    recordRegion,
    recordWrite,
    recordFrame,
    desktopCalendar,
    isQuitting: () => quitting,
    setQuitting: (value) => {
      quitting = value
    }
  }
  setRuntime(runtime)

  settings.onChange((s) => windows.broadcastSettingsChanged(s))

  // 4) 安全、主题、菜单、IPC（qizuo-plugin:// 协议需在窗口加载前注册）
  installPluginProtocol(userDataDir, logger)
  installCsp(logger)
  bindNativeTheme(settings)
  installAppMenu({
    showSettings: () => {
      windows.showAndFocus()
      windows.deliverOrQueue({ type: 'navigate', to: '/settings' })
    },
    openGuide: () => {
      void openGuideFile(logger)
    }
  })
  registerAllIpc()

  // 5) 全局快捷键：唤起/隐藏主窗口（唤起后按 focusSearchOnShow 自动打开搜索）
  shortcuts.start(() => {
    const action = windows.toggleMainWindow()
    if (action === 'shown' && settings.get().shortcuts.focusSearchOnShow) {
      windows.deliverOrQueue({ type: 'openSearch' })
    }
  })

  // 6) 托盘 + 窗口（静默启动只驻留托盘）
  tray.create()
  const silent = isSilentStart()
  if (!silent) {
    const s = settings.get()
    // 恢复上次打开的工具：按该工具的实际打开方式决定（独立窗口 or 主窗口内工作区）
    const candidateId = s.restoreLastTool ? s.lastToolId : null
    const lastDescriptor = candidateId ? registry.get(candidateId) : null
    const lastUsable = Boolean(
      candidateId && lastDescriptor && lastDescriptor.enabled && lastDescriptor.platformSupported
    )
    let initialRoute: string | undefined
    let restoreWindowTool: { id: string; name: string } | null = null
    if (candidateId && lastDescriptor && lastUsable) {
      const mode = resolveToolOpenMode(s, candidateId)
      if (mode === 'workspace') initialRoute = `/tools/${candidateId}`
      else restoreWindowTool = { id: candidateId, name: lastDescriptor.manifest.name }
    }
    windows.createMainWindow({ show: true, ...(initialRoute ? { initialRoute } : {}) })
    if (restoreWindowTool) {
      windows.openToolWindow(restoreWindowTool.id, restoreWindowTool.name)
      logger.info('restore-last-tool-window', restoreWindowTool.id)
    }
  } else {
    logger.info('silent-start', '主窗口不创建，仅驻留托盘')
  }

  app.on('activate', () => {
    windows.showAndFocus()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    if (cleanedUp) return
    cleanedUp = true
    quitting = true
    shortcuts.unregisterAll()
    windows.closeAllToolWindows()
    recordRegion.finishOnQuit()
    recordWrite.disposeAll()
    recordFrame.disposeAll()
    desktopCalendar.disposeOnQuit()
    tray.destroy()
    void mcp.dispose()
    void lanTransfer.stopShare()
    closeDatabase(db)
  })
}

export async function bootstrap(): Promise<void> {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  app.on('second-instance', () => {
    try {
      getRuntime().windows.showAndFocus()
    } catch {
      // 运行时尚未初始化（首个实例还在启动中）
    }
  })
  await app.whenReady()
  try {
    await start()
  } catch (err) {
    console.error(err)
    try {
      dialog.showErrorBox('Qizuo 工具箱', '应用启动失败，请重试或查看日志')
    } catch {
      // ignore
    }
    app.quit()
  }
}
