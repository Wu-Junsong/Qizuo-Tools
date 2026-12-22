import type { AppPlatform, CapabilityId } from './types'
import type { ToolManifest } from './manifest'
import type { McpServerConfig } from './mcp'

export type ThemeMode = 'light' | 'dark' | 'system'
export type OpenMode = 'workspace' | 'window'
export type CardView = 'grid' | 'list'

export interface Shortcuts {
  /** 系统级快捷键：唤起/隐藏主窗口（默认 CommandOrControl+Shift+Q） */
  toggleWindow: string
  /** 应用内快捷键：打开搜索浮层（默认 CommandOrControl+K，仅窗口聚焦时生效） */
  openSearch: string
  /** 通过全局快捷键唤起窗口后是否自动打开搜索浮层 */
  focusSearchOnShow: boolean
  quickOpen: string[]
}

export type AppNoticeKind = 'db-recovered' | 'upgraded'

export interface AppNotice {
  id: string
  kind: AppNoticeKind
  version?: string
  backupFile?: string
  createdAt: number
}

export interface WindowBounds {
  x?: number
  y?: number
  w: number
  h: number
  maximized: boolean
}

export interface Settings {
  /** 2：默认关闭行为改为最小化到托盘（v1 旧文档迁移时强制开启一次） */
  schemaVersion: 2
  theme: ThemeMode
  /** 默认打开方式：默认 'window'（所有工具在独立窗口打开） */
  defaultOpenMode: OpenMode
  /** 单个工具的打开方式覆盖：pluginId → 'workspace'（未列出的跟随 defaultOpenMode） */
  toolOpenModes: Record<string, OpenMode>
  restoreLastTool: boolean
  lastToolId: string | null
  shortcuts: Shortcuts
  windowBounds: WindowBounds
  cardView: CardView
  /** v1.1 基础设置 */
  launchAtLogin: boolean
  closeToTray: boolean
  notificationsEnabled: boolean
  soundEnabled: boolean
  /** v1.2：以下三项仅 main 可写，不在 settings:patch 白名单内 */
  lastRunVersion: string | null
  trayHintShown: boolean
  pendingNotices: AppNotice[]
  /** 已配置的外部 MCP server（插件可通过 mcp 能力调用它们的工具） */
  mcpServers: McpServerConfig[]
}

/** settings:patch 可写字段（白名单由 SETTINGS_PATCH_KEYS 约束）。 */
export interface SettingsPatch {
  theme?: ThemeMode
  defaultOpenMode?: OpenMode
  toolOpenModes?: Record<string, OpenMode>
  restoreLastTool?: boolean
  lastToolId?: string | null
  shortcuts?: Partial<Shortcuts>
  windowBounds?: Partial<WindowBounds>
  cardView?: CardView
  launchAtLogin?: boolean
  closeToTray?: boolean
  notificationsEnabled?: boolean
  soundEnabled?: boolean
  /** 外部 MCP server 配置（增删改整体覆盖） */
  mcpServers?: McpServerConfig[]
}

export const SETTINGS_PATCH_KEYS: readonly string[] = [
  'theme',
  'defaultOpenMode',
  'toolOpenModes',
  'restoreLastTool',
  'lastToolId',
  'shortcuts',
  'windowBounds',
  'cardView',
  'launchAtLogin',
  'closeToTray',
  'notificationsEnabled',
  'soundEnabled',
  'mcpServers'
]

export const DEFAULT_SHORTCUTS: Shortcuts = {
  toggleWindow: 'CommandOrControl+Shift+Q',
  openSearch: 'CommandOrControl+K',
  focusSearchOnShow: true,
  quickOpen: []
}

export const DEFAULT_WINDOW_BOUNDS: WindowBounds = {
  w: 1100,
  h: 720,
  maximized: false
}

export function createDefaultSettings(): Settings {
  return {
    schemaVersion: 2,
    theme: 'light',
    defaultOpenMode: 'window',
    toolOpenModes: {},
    restoreLastTool: true,
    lastToolId: null,
    shortcuts: { ...DEFAULT_SHORTCUTS, quickOpen: [] },
    windowBounds: { ...DEFAULT_WINDOW_BOUNDS },
    cardView: 'grid',
    launchAtLogin: false,
    closeToTray: true,
    notificationsEnabled: true,
    soundEnabled: true,
    lastRunVersion: null,
    trayHintShown: false,
    pendingNotices: [],
    mcpServers: []
  }
}

/** 合并持久化文档与默认值，容忍旧版本缺字段。 */
export function normalizeSettings(raw: unknown): Settings {
  const base = createDefaultSettings()
  if (typeof raw !== 'object' || raw === null) return base
  const doc = raw as Partial<Settings>
  const shortcuts = { ...base.shortcuts, ...(doc.shortcuts ?? {}) }
  const shortcutsSafe: Shortcuts = {
    toggleWindow: typeof shortcuts.toggleWindow === 'string' ? shortcuts.toggleWindow : base.shortcuts.toggleWindow,
    openSearch: typeof shortcuts.openSearch === 'string' ? shortcuts.openSearch : base.shortcuts.openSearch,
    focusSearchOnShow: typeof shortcuts.focusSearchOnShow === 'boolean' ? shortcuts.focusSearchOnShow : true,
    quickOpen: Array.isArray(shortcuts.quickOpen) ? shortcuts.quickOpen.filter((v): v is string => typeof v === 'string') : []
  }
  const bounds = { ...base.windowBounds, ...(doc.windowBounds ?? {}) }
  const toolOpenModes: Record<string, OpenMode> = {}
  if (typeof doc.toolOpenModes === 'object' && doc.toolOpenModes !== null) {
    for (const [id, mode] of Object.entries(doc.toolOpenModes)) {
      if (mode === 'workspace' || mode === 'window') toolOpenModes[id] = mode
    }
  }
  // v1 时代 closeToTray 默认为 false；升级到 v2 时统一改为默认开启（minimize to tray），v2 起尊重用户设置
  const docVersion = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 1
  return {
    schemaVersion: 2,
    theme: doc.theme === 'dark' || doc.theme === 'system' || doc.theme === 'light' ? doc.theme : base.theme,
    defaultOpenMode: doc.defaultOpenMode === 'workspace' ? 'workspace' : 'window',
    toolOpenModes,
    restoreLastTool: typeof doc.restoreLastTool === 'boolean' ? doc.restoreLastTool : base.restoreLastTool,
    lastToolId: typeof doc.lastToolId === 'string' ? doc.lastToolId : null,
    shortcuts: shortcutsSafe,
    windowBounds: {
      ...(typeof bounds.x === 'number' ? { x: bounds.x } : {}),
      ...(typeof bounds.y === 'number' ? { y: bounds.y } : {}),
      w: typeof bounds.w === 'number' && bounds.w >= 900 ? bounds.w : base.windowBounds.w,
      h: typeof bounds.h === 'number' && bounds.h >= 600 ? bounds.h : base.windowBounds.h,
      maximized: typeof bounds.maximized === 'boolean' ? bounds.maximized : false
    },
    cardView: doc.cardView === 'list' ? 'list' : 'grid',
    launchAtLogin: typeof doc.launchAtLogin === 'boolean' ? doc.launchAtLogin : base.launchAtLogin,
    closeToTray:
      docVersion >= 2 && typeof doc.closeToTray === 'boolean' ? doc.closeToTray : base.closeToTray,
    notificationsEnabled:
      typeof doc.notificationsEnabled === 'boolean' ? doc.notificationsEnabled : base.notificationsEnabled,
    soundEnabled: typeof doc.soundEnabled === 'boolean' ? doc.soundEnabled : base.soundEnabled,
    lastRunVersion: typeof doc.lastRunVersion === 'string' ? doc.lastRunVersion : null,
    trayHintShown: typeof doc.trayHintShown === 'boolean' ? doc.trayHintShown : false,
    pendingNotices: Array.isArray(doc.pendingNotices)
      ? doc.pendingNotices.filter((n): n is AppNotice => typeof n === 'object' && n !== null && typeof (n as AppNotice).id === 'string')
      : [],
    mcpServers: Array.isArray(doc.mcpServers)
      ? doc.mcpServers.filter((s): s is McpServerConfig => isMcpServerConfig(s))
      : []
  }
}

/** 外部 MCP server 配置的结构校验（持久化读取与设置写入共用） */
export function isMcpServerConfig(value: unknown): value is McpServerConfig {
  if (typeof value !== 'object' || value === null) return false
  const cfg = value as Partial<McpServerConfig>
  if (typeof cfg.id !== 'string' || !/^[a-z][a-z0-9-]{2,31}$/.test(cfg.id)) return false
  if (typeof cfg.name !== 'string' || cfg.name.trim().length === 0) return false
  if (cfg.transport !== 'stdio') return false
  if (typeof cfg.command !== 'string' || cfg.command.trim().length === 0) return false
  if (!Array.isArray(cfg.args) || cfg.args.some((a) => typeof a !== 'string')) return false
  if (cfg.env !== undefined) {
    if (typeof cfg.env !== 'object' || cfg.env === null || Array.isArray(cfg.env)) return false
    if (Object.values(cfg.env).some((v) => typeof v !== 'string')) return false
  }
  if (typeof cfg.enabled !== 'boolean') return false
  return true
}

/** 计算单个工具的实际打开方式：工具单独设置优先，否则用默认设置 */
export function resolveToolOpenMode(
  settings: Pick<Settings, 'defaultOpenMode' | 'toolOpenModes'>,
  pluginId: string
): OpenMode {
  return settings.toolOpenModes[pluginId] ?? settings.defaultOpenMode
}

export interface RecentItem {
  id: string
  at: number
}

export interface UsageState {
  favorites: string[]
  recent: RecentItem[]
}

export type PermissionDecision = 'granted' | 'denied'

export interface PermissionRecord {
  pluginId: string
  capability: CapabilityId
  decision: PermissionDecision
  decidedAt: number
}

/** 权限确认弹窗载荷：主进程创建权限小窗口时携带，经 permission:get 交渲染层展示 */
export interface PermissionDialogPayload {
  title: string
  message: string
  detail: string
  allowLabel: string
  denyLabel: string
}

export type AuthAction = 'requested' | 'granted' | 'denied' | 'revoked'

export interface AuthRecord {
  id: number
  pluginId: string
  capability: CapabilityId
  action: AuthAction
  at: number
}

export type PendingIntent = { type: 'openSearch' } | { type: 'navigate'; to: string }

export interface AppInfo {
  name: string
  version: string
  platform: AppPlatform
  isPackaged: boolean
  userDataDir: string
  dbPath: string
  shortcutLabels: { toggleWindow: string; openSearch: string }
  notices: AppNotice[]
  lastRunVersion: string | null
  locale: string
}

export interface SelfState {
  mode: 'main' | 'window'
  pluginId: string | null
  platform: AppPlatform
  manifest: ToolManifest | null
}

/** 宿主窗口的即时状态（自定义标题栏 / 抓屏恢复校验用） */
export interface WindowState {
  /** 是否处于最大化 */
  maximized: boolean
  /** 是否可见（隐藏状态下为 false） */
  visible: boolean
  /** 是否为当前焦点窗口 */
  focused: boolean
}

export type ShortcutScope = 'toggleWindow' | 'openSearch'

export interface ShortcutValidatePayload {
  scope: ShortcutScope
  accelerator: string
  prev?: string
}

export interface ShortcutValidateResult {
  ok: boolean
  conflictWith?: ShortcutScope
  message?: string
}

export interface PluginStateRecord {
  id: string
  kind: 'builtin' | 'local'
  version: string
  trusted: boolean
  enabled: boolean
  installPath: string
  installedAt: number
  updatedAt: number
}
