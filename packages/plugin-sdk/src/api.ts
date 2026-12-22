import type { CapabilityRequest } from './capability'
import type { ImportResult, PluginDescriptor } from './manifest'
import type {
  McpServerConfig,
  McpServerState,
  McpStatus,
  McpToolInfo
} from './mcp'
import type {
  AppInfo,
  AuthRecord,
  OpenMode,
  PendingIntent,
  PermissionDialogPayload,
  PermissionRecord,
  SelfState,
  Settings,
  SettingsPatch,
  ShortcutValidatePayload,
  ShortcutValidateResult,
  UsageState,
  WindowState
} from './settings'
import type { CapabilityId, IpcCode, IpcResult, ToastKind } from './types'

export type { IpcCode, IpcResult }

/** preload 通过 contextBridge 暴露到 window.qizuo 的唯一受控 API（不含 ipcRenderer）。 */
export interface QizuoApi {
  readonly sdkVersion: string
  readonly app: {
    info(): Promise<IpcResult<AppInfo>>
    consumeNotice(id: string): Promise<IpcResult<boolean>>
    rendererReady(): Promise<IpcResult<{ pendingIntent: PendingIntent | null }>>
    openUserDataDir(): Promise<IpcResult<boolean>>
    showDbFile(): Promise<IpcResult<boolean>>
    openExternal(url: string): Promise<IpcResult<boolean>>
    resetToolData(pluginId: string): Promise<IpcResult<boolean>>
    resetAllToolData(): Promise<IpcResult<boolean>>
    uninstall(payload: { confirm: true }): Promise<IpcResult<boolean>>
    openGuide(): Promise<IpcResult<boolean>>
    openLogDir(): Promise<IpcResult<boolean>>
    exportDiagnostics(): Promise<IpcResult<{ filePath: string }>>
  }
  readonly settings: {
    get(): Promise<IpcResult<Settings>>
    patch(patch: SettingsPatch): Promise<IpcResult<Settings>>
    reset(): Promise<IpcResult<Settings>>
  }
  readonly usage: {
    get(): Promise<IpcResult<UsageState>>
    record(pluginId: string): Promise<IpcResult<UsageState>>
    rollback(pluginId: string): Promise<IpcResult<UsageState>>
    clearRecent(): Promise<IpcResult<UsageState>>
    toggleFavorite(pluginId: string): Promise<IpcResult<UsageState>>
  }
  readonly plugins: {
    list(): Promise<IpcResult<PluginDescriptor[]>>
    setEnabled(id: string, enabled: boolean): Promise<IpcResult<PluginDescriptor>>
    hasData(id: string): Promise<IpcResult<boolean>>
    platformSupported(id: string): Promise<IpcResult<boolean>>
    import(): Promise<IpcResult<ImportResult | null>>
    update(id: string): Promise<IpcResult<ImportResult | null>>
    remove(id: string, deleteData: boolean): Promise<IpcResult<boolean>>
    setTrusted(id: string, trusted: boolean): Promise<IpcResult<boolean>>
    revealFolder(id: string): Promise<IpcResult<boolean>>
  }
  readonly cap: {
    invoke(req: CapabilityRequest): Promise<IpcResult<unknown>>
  }
  /** 截图覆盖层专用：覆盖窗口渲染进程向宿主取本屏截图、提交框选/取色结果（主/工具窗口调用会被拒绝） */
  readonly overlay: {
    get(): Promise<IpcResult<{ dataUrl: string; mode: 'screenshot' | 'pick' } | null>>
    done(payload: { cancelled: boolean; dataUrl?: string; hex?: string }): Promise<IpcResult<boolean>>
  }
  /** 权限确认弹窗专用：permission 窗口渲染进程取弹窗内容、提交决策、按内容高度收窗（主/工具窗口调用会被拒绝） */
  readonly permission: {
    get(): Promise<IpcResult<PermissionDialogPayload | null>>
    answer(decision: 'allow' | 'deny'): Promise<IpcResult<boolean>>
    /** 内容渲染完成后上报卡片高度，主进程把窗口收紧到内容大小 */
    resize(height: number): Promise<IpcResult<boolean>>
    /** 按位移增量移动窗口（透明窗体上 -webkit-app-region 拖拽失效，走手动移动） */
    move(dx: number, dy: number): Promise<IpcResult<boolean>>
  }
  /** MCP：宿主服务状态、外部 MCP server 管理、已注册工具清单 */
  readonly mcp: {
    status(): Promise<IpcResult<McpStatus>>
    listTools(): Promise<IpcResult<McpToolInfo[]>>
    listServers(): Promise<IpcResult<McpServerState[]>>
    upsertServer(config: McpServerConfig): Promise<IpcResult<McpServerState[]>>
    removeServer(id: string): Promise<IpcResult<McpServerState[]>>
    testServer(id: string): Promise<IpcResult<McpServerState>>
  }
  readonly perm: {
    list(pluginId?: string): Promise<IpcResult<PermissionRecord[]>>
    revoke(pluginId: string, capability: CapabilityId): Promise<IpcResult<boolean>>
    records(): Promise<IpcResult<AuthRecord[]>>
  }
  readonly window: {
    openTool(pluginId: string, mode: OpenMode): Promise<IpcResult<{ windowId?: number }>>
    selfState(): Promise<IpcResult<SelfState>>
    minimize(): Promise<IpcResult<boolean>>
    toggleMaximize(): Promise<IpcResult<{ maximized: boolean }>>
    close(): Promise<IpcResult<boolean>>
    state(): Promise<IpcResult<WindowState>>
  }
  readonly shortcut: {
    validate(payload: ShortcutValidatePayload): Promise<IpcResult<ShortcutValidateResult>>
  }
  readonly on: {
    settingsChanged(cb: (settings: Settings) => void): () => void
    pluginsChanged(cb: (plugins: PluginDescriptor[]) => void): () => void
    soundPlay(cb: (payload: { kind: 'notify' }) => void): () => void
    searchOpen(cb: () => void): () => void
    navigate(cb: (payload: { to: string }) => void): () => void
    toast(cb: (payload: { message: string; kind?: ToastKind }) => void): () => void
    windowMaximized(cb: (maximized: boolean) => void): () => void
    /** 收藏/最近使用变更：任一窗口（含独立工具窗口）改动后由 main 广播给所有窗口 */
    usageChanged(cb: (usage: UsageState) => void): () => void
  }
}
