import {
  DEFAULT_MESSAGES,
  type AppInfo,
  type ImportResult,
  type IpcCode,
  type IpcResult,
  type QizuoApi
} from '@qizuo/plugin-sdk'
import { useToastStore } from '@/stores/toast'

export class ApiError extends Error {
  constructor(
    public readonly code: IpcCode,
    message: string
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

function bridge(): QizuoApi {
  const api = window.qizuo
  if (!api) throw new ApiError('INTERNAL_ERROR', '应用接口未就绪，请重启应用')
  return api
}

/** 统一信封解包：失败时 Toast（除非 silent）并抛出 ApiError，组件只需 catch 或忽略 */
export async function unwrap<T>(
  promise: Promise<IpcResult<T>>,
  opts: { silent?: boolean } = {}
): Promise<T> {
  let res: IpcResult<T>
  try {
    res = await promise
  } catch (err) {
    const message = err instanceof Error ? err.message : DEFAULT_MESSAGES.INTERNAL_ERROR
    if (!opts.silent) useToastStore().error(message)
    throw new ApiError('INTERNAL_ERROR', message)
  }
  if (res.code !== 'OK') {
    const message = res.message || DEFAULT_MESSAGES[res.code]
    if (!opts.silent) useToastStore().error(message)
    throw new ApiError(res.code, message)
  }
  return res.data as T
}

export const appApi = {
  info: (): Promise<AppInfo> => unwrap(bridge().app.info()),
  consumeNotice: (id: string): Promise<boolean> => unwrap(bridge().app.consumeNotice(id), { silent: true }),
  rendererReady: () => unwrap(bridge().app.rendererReady(), { silent: true }),
  openUserDataDir: (): Promise<boolean> => unwrap(bridge().app.openUserDataDir()),
  showDbFile: (): Promise<boolean> => unwrap(bridge().app.showDbFile()),
  openExternal: (url: string): Promise<boolean> => unwrap(bridge().app.openExternal(url)),
  resetToolData: (pluginId: string): Promise<boolean> => unwrap(bridge().app.resetToolData(pluginId)),
  resetAllToolData: (): Promise<boolean> => unwrap(bridge().app.resetAllToolData()),
  uninstall: (): Promise<boolean> => unwrap(bridge().app.uninstall({ confirm: true })),
  openGuide: (): Promise<boolean> => unwrap(bridge().app.openGuide()),
  openLogDir: (): Promise<boolean> => unwrap(bridge().app.openLogDir()),
  exportDiagnostics: () => unwrap(bridge().app.exportDiagnostics())
}

export const settingsApi = {
  get: () => unwrap(bridge().settings.get()),
  patch: (patch: Parameters<QizuoApi['settings']['patch']>[0]) => unwrap(bridge().settings.patch(patch)),
  reset: () => unwrap(bridge().settings.reset())
}

export const usageApi = {
  get: () => unwrap(bridge().usage.get()),
  record: (pluginId: string) => unwrap(bridge().usage.record(pluginId)),
  rollback: (pluginId: string) => unwrap(bridge().usage.rollback(pluginId)),
  clearRecent: () => unwrap(bridge().usage.clearRecent()),
  toggleFavorite: (pluginId: string) => unwrap(bridge().usage.toggleFavorite(pluginId))
}

export const pluginsApi = {
  list: () => unwrap(bridge().plugins.list()),
  setEnabled: (id: string, enabled: boolean) => unwrap(bridge().plugins.setEnabled(id, enabled)),
  hasData: (id: string) => unwrap(bridge().plugins.hasData(id)),
  platformSupported: (id: string) => unwrap(bridge().plugins.platformSupported(id)),
  importPlugin: (): Promise<ImportResult | null> => unwrap(bridge().plugins.import()),
  update: (id: string): Promise<ImportResult | null> => unwrap(bridge().plugins.update(id)),
  remove: (id: string, deleteData: boolean) => unwrap(bridge().plugins.remove(id, deleteData)),
  setTrusted: (id: string, trusted: boolean) => unwrap(bridge().plugins.setTrusted(id, trusted)),
  revealFolder: (id: string) => unwrap(bridge().plugins.revealFolder(id))
}

export const capApi = {
  /** 能力调用：权限被拒绝由工具自行提示，这里不弹全局 Toast */
  invoke: (req: Parameters<QizuoApi['cap']['invoke']>[0]) =>
    unwrap(bridge().cap.invoke(req), { silent: true })
}

export const permApi = {
  list: (pluginId?: string) => unwrap(bridge().perm.list(pluginId)),
  revoke: (pluginId: string, capability: Parameters<QizuoApi['perm']['revoke']>[1]) =>
    unwrap(bridge().perm.revoke(pluginId, capability)),
  records: () => unwrap(bridge().perm.records())
}

export const windowApi = {
  selfState: () => unwrap(bridge().window.selfState(), { silent: true }),
  openTool: (pluginId: string, mode: Parameters<QizuoApi['window']['openTool']>[1]) =>
    unwrap(bridge().window.openTool(pluginId, mode)),
  minimize: () => unwrap(bridge().window.minimize(), { silent: true }),
  toggleMaximize: () => unwrap(bridge().window.toggleMaximize(), { silent: true }),
  close: () => unwrap(bridge().window.close(), { silent: true }),
  state: () => unwrap(bridge().window.state(), { silent: true }),
  onMaximizedChanged: (cb: (maximized: boolean) => void): (() => void) =>
    bridge().on.windowMaximized(cb)
}

export const shortcutApi = {
  validate: (payload: Parameters<QizuoApi['shortcut']['validate']>[0]) =>
    unwrap(bridge().shortcut.validate(payload))
}

export const mcpApi = {
  status: () => unwrap(bridge().mcp.status()),
  listTools: () => unwrap(bridge().mcp.listTools()),
  listServers: () => unwrap(bridge().mcp.listServers()),
  upsertServer: (config: Parameters<QizuoApi['mcp']['upsertServer']>[0]) =>
    unwrap(bridge().mcp.upsertServer(config)),
  removeServer: (id: string) => unwrap(bridge().mcp.removeServer(id)),
  testServer: (id: string) => unwrap(bridge().mcp.testServer(id))
}

export const api = {
  app: appApi,
  settings: settingsApi,
  usage: usageApi,
  plugins: pluginsApi,
  cap: capApi,
  perm: permApi,
  window: windowApi,
  shortcut: shortcutApi,
  mcp: mcpApi,
  events: () => bridge().on
}
