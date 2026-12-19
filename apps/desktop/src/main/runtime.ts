import type { DbHandle } from './db/transaction'
import type { Logger } from './shared/logger'
import type { SettingsStore } from './services/settings-store'
import type { UsageService } from './services/usage-service'
import type { NoticeService } from './services/notice-service'
import type { PluginRegistry } from './services/plugin-registry'
import type { PluginInstaller } from './services/plugin-installer'
import type { PluginStorage } from './services/plugin-storage'
import type { PermissionService } from './services/permission-service'
import type { CapabilityDispatcher } from './capabilities'
import type { WindowManager } from './app/window-manager'
import type { NotificationService } from './services/notification-service'
import type { ShortcutService } from './services/shortcut-service'
import type { AutostartService } from './services/autostart-service'
import type { TrayService } from './services/tray-service'
import type { ScreenshotOverlayService } from './services/screenshot-overlay'
import type { McpService } from './mcp/service'
import type { PluginsRepo } from './repositories/plugins-repo'
import type { PermissionsRepo } from './repositories/permissions-repo'
import type { AuthRecordsRepo } from './repositories/auth-records-repo'

/** 主进程运行时容器：lifecycle 组装，IPC handler 通过 getRuntime() 访问。 */
export interface Runtime {
  db: DbHandle
  dbPath: string
  userDataDir: string
  logger: Logger
  settings: SettingsStore
  usage: UsageService
  notices: NoticeService
  pluginsRepo: PluginsRepo
  permissionsRepo: PermissionsRepo
  authRecordsRepo: AuthRecordsRepo
  registry: PluginRegistry
  installer: PluginInstaller
  storage: PluginStorage
  permissions: PermissionService
  capabilities: CapabilityDispatcher
  shortcuts: ShortcutService
  autostart: AutostartService
  notifications: NotificationService
  windows: WindowManager
  tray: TrayService
  mcp: McpService
  screenshotOverlay: ScreenshotOverlayService
  isQuitting(): boolean
  setQuitting(value: boolean): void
}

let current: Runtime | null = null

export function setRuntime(runtime: Runtime): void {
  current = runtime
}

export function getRuntime(): Runtime {
  if (!current) throw new Error('应用尚未初始化')
  return current
}

export function clearRuntime(): void {
  current = null
}
