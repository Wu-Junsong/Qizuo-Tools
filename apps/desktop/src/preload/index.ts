import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  CH,
  getSdkVersion,
  type CapabilityId,
  type CapabilityRequest,
  type OpenMode,
  type QizuoApi,
  type RecordRegionRect,
  type RecordSourceType,
  type SettingsPatch,
  type ShortcutValidatePayload
} from '@qizuo/plugin-sdk'

function invoke<T>(channel: string, payload?: unknown): Promise<T> {
  return ipcRenderer.invoke(channel, payload) as Promise<T>
}

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => {
    callback(payload)
  }
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: QizuoApi = {
  sdkVersion: getSdkVersion(),
  app: {
    info: () => invoke(CH.APP_INFO),
    consumeNotice: (id) => invoke(CH.APP_CONSUME_NOTICE, { id }),
    rendererReady: () => invoke(CH.APP_RENDERER_READY),
    openUserDataDir: () => invoke(CH.APP_OPEN_USER_DATA_DIR),
    showDbFile: () => invoke(CH.APP_SHOW_DB_FILE),
    openExternal: (url) => invoke(CH.APP_OPEN_EXTERNAL, url),
    resetToolData: (pluginId) => invoke(CH.APP_RESET_TOOL_DATA, { pluginId }),
    resetAllToolData: () => invoke(CH.APP_RESET_ALL_TOOL_DATA),
    uninstall: (payload: { confirm: true }) => invoke(CH.APP_UNINSTALL, payload),
    openGuide: () => invoke(CH.APP_OPEN_GUIDE),
    openLogDir: () => invoke(CH.APP_OPEN_LOG_DIR),
    exportDiagnostics: () => invoke(CH.APP_EXPORT_DIAGNOSTICS)
  },
  settings: {
    get: () => invoke(CH.SETTINGS_GET),
    patch: (patch: SettingsPatch) => invoke(CH.SETTINGS_PATCH, patch),
    reset: () => invoke(CH.SETTINGS_RESET)
  },
  usage: {
    get: () => invoke(CH.USAGE_GET),
    record: (pluginId) => invoke(CH.USAGE_RECORD, pluginId),
    rollback: (pluginId) => invoke(CH.USAGE_ROLLBACK, pluginId),
    clearRecent: () => invoke(CH.USAGE_CLEAR_RECENT),
    toggleFavorite: (pluginId) => invoke(CH.USAGE_TOGGLE_FAVORITE, pluginId)
  },
  plugins: {
    list: () => invoke(CH.PLUGINS_LIST),
    setEnabled: (id, enabled) => invoke(CH.PLUGINS_SET_ENABLED, { id, enabled }),
    hasData: (id) => invoke(CH.PLUGINS_HAS_DATA, { id }),
    platformSupported: (id) => invoke(CH.PLUGINS_PLATFORM_SUPPORTED, { id }),
    import: () => invoke(CH.PLUGINS_IMPORT),
    update: (id) => invoke(CH.PLUGINS_UPDATE, { id }),
    remove: (id, deleteData) => invoke(CH.PLUGINS_REMOVE, { id, deleteData }),
    setTrusted: (id, trusted) => invoke(CH.PLUGINS_SET_TRUSTED, { id, trusted }),
    revealFolder: (id) => invoke(CH.PLUGINS_REVEAL_FOLDER, { id })
  },
  cap: {
    invoke: (req: CapabilityRequest) => invoke(CH.CAP_INVOKE, req)
  },
  overlay: {
    get: () => invoke(CH.OVERLAY_GET),
    done: (payload: { cancelled: boolean; dataUrl?: string; hex?: string }) =>
      invoke(CH.OVERLAY_DONE, payload)
  },
  permission: {
    get: () => invoke(CH.PERMISSION_GET),
    answer: (decision: 'allow' | 'deny') => invoke(CH.PERMISSION_ANSWER, { decision }),
    resize: (height: number) => invoke(CH.PERMISSION_RESIZE, { height }),
    move: (dx: number, dy: number) => invoke(CH.PERMISSION_MOVE, { dx, dy })
  },
  record: {
    getSources: (types: RecordSourceType[], thumbnailSize?: { width: number; height: number }) =>
      invoke(CH.RECORD_GET_SOURCES, { types, thumbnailSize }),
    start: (filePath?: string) => invoke(CH.RECORD_START, { filePath }),
    writeChunk: (token: string, chunk: string) => invoke(CH.RECORD_WRITE_CHUNK, { token, chunk }),
    stop: (token: string) => invoke(CH.RECORD_STOP, { token }),
    abort: (token: string) => invoke(CH.RECORD_ABORT, { token }),
    list: () => invoke(CH.RECORD_LIST),
    saveAs: (from: string, to: string) => invoke(CH.RECORD_SAVE_AS, { from, to }),
    showFrame: (selection: {
      rect: { left: number; top: number; width: number; height: number }
      displayX: number
      displayY: number
    }) => invoke(CH.RECORD_FRAME_SHOW, { rect: selection.rect, display: { x: selection.displayX, y: selection.displayY } }),
    hideFrame: () => invoke(CH.RECORD_FRAME_HIDE),
    pickRegion: () => invoke(CH.RECORD_REGION_START),
    regionDone: (payload: {
      cancelled: boolean
      rect?: RecordRegionRect
      clientWidth?: number
      clientHeight?: number
    }) => invoke(CH.RECORD_REGION_DONE, payload)
  },
  calendar: {
    toggle: () => invoke(CH.CALENDAR_TOGGLE),
    state: () => invoke(CH.CALENDAR_STATE),
    move: (dx: number, dy: number) => invoke(CH.CALENDAR_MOVE, { dx, dy }),
    mode: (mode: 'pill' | 'panel') => invoke(CH.CALENDAR_MODE, { mode }),
    attachment: {
      save: (itemId: string, name: string, data: Uint8Array) =>
        invoke(CH.CALENDAR_ATTACHMENT_SAVE, { itemId, name, data }),
      open: (itemId: string, name: string) => invoke(CH.CALENDAR_ATTACHMENT_OPEN, { itemId, name }),
      remove: (itemId: string, name: string) => invoke(CH.CALENDAR_ATTACHMENT_DELETE, { itemId, name })
    },
    reminder: {
      show: (payload) => invoke(CH.CALENDAR_REMINDER_SHOW, payload),
      get: () => invoke(CH.CALENDAR_REMINDER_GET),
      close: () => invoke(CH.CALENDAR_REMINDER_CLOSE)
    }
  },
  mcp: {
    status: () => invoke(CH.MCP_STATUS),
    listTools: () => invoke(CH.MCP_LIST_TOOLS),
    listServers: () => invoke(CH.MCP_LIST_SERVERS),
    upsertServer: (config) => invoke(CH.MCP_UPSERT_SERVER, config),
    removeServer: (id) => invoke(CH.MCP_REMOVE_SERVER, { id }),
    testServer: (id) => invoke(CH.MCP_TEST_SERVER, { id })
  },
  perm: {
    list: (pluginId?: string) => invoke(CH.PERM_LIST, pluginId ? { pluginId } : undefined),
    revoke: (pluginId: string, capability: CapabilityId) =>
      invoke(CH.PERM_REVOKE, { pluginId, capability }),
    records: () => invoke(CH.PERM_RECORDS)
  },
  window: {
    openTool: (pluginId: string, mode: OpenMode) => invoke(CH.WINDOW_OPEN_TOOL, { pluginId, mode }),
    selfState: () => invoke(CH.WINDOW_SELF_STATE),
    minimize: () => invoke(CH.WINDOW_MINIMIZE),
    toggleMaximize: () => invoke(CH.WINDOW_TOGGLE_MAXIMIZE),
    close: () => invoke(CH.WINDOW_CLOSE),
    state: () => invoke(CH.WINDOW_STATE)
  },
  shortcut: {
    validate: (payload: ShortcutValidatePayload) => invoke(CH.SHORTCUT_VALIDATE, payload)
  },
  on: {
    settingsChanged: (cb) => subscribe(CH.SETTINGS_CHANGED, cb),
    pluginsChanged: (cb) => subscribe(CH.PLUGINS_CHANGED, cb),
    soundPlay: (cb) => subscribe(CH.SOUND_PLAY, cb),
    searchOpen: (cb) => subscribe(CH.SEARCH_OPEN, () => cb()),
    navigate: (cb) => subscribe(CH.NAVIGATE, cb),
    toast: (cb) => subscribe(CH.TOAST, cb),
    windowMaximized: (cb) => subscribe(CH.WINDOW_MAXIMIZED_CHANGED, cb),
    usageChanged: (cb) => subscribe(CH.USAGE_CHANGED, cb)
  }
}

contextBridge.exposeInMainWorld('qizuo', api)
