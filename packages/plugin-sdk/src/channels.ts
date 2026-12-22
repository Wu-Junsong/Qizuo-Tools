/** 全部 IPC 通道字符串的唯一真源；main / preload / renderer 一律从此 import。 */
export const CH = {
  // app（12 个 invoke）
  APP_INFO: 'qizuo:app:info',
  APP_CONSUME_NOTICE: 'qizuo:app:consumeNotice',
  APP_OPEN_GUIDE: 'qizuo:app:openGuide',
  APP_OPEN_LOG_DIR: 'qizuo:app:openLogDir',
  APP_EXPORT_DIAGNOSTICS: 'qizuo:app:exportDiagnostics',
  APP_RENDERER_READY: 'qizuo:app:rendererReady',
  APP_OPEN_USER_DATA_DIR: 'qizuo:app:openUserDataDir',
  APP_SHOW_DB_FILE: 'qizuo:app:showDbFile',
  APP_OPEN_EXTERNAL: 'qizuo:app:openExternal',
  APP_RESET_TOOL_DATA: 'qizuo:app:resetToolData',
  APP_RESET_ALL_TOOL_DATA: 'qizuo:app:resetAllToolData',
  APP_UNINSTALL: 'qizuo:app:uninstall',

  // settings（3 个 invoke + 1 个 on）
  SETTINGS_GET: 'qizuo:settings:get',
  SETTINGS_PATCH: 'qizuo:settings:patch',
  SETTINGS_RESET: 'qizuo:settings:reset',
  SETTINGS_CHANGED: 'qizuo:settings:changed',

  // usage（5 个 invoke + 1 个 on）
  USAGE_GET: 'qizuo:usage:get',
  USAGE_RECORD: 'qizuo:usage:record',
  USAGE_ROLLBACK: 'qizuo:usage:rollback',
  USAGE_CLEAR_RECENT: 'qizuo:usage:clearRecent',
  USAGE_TOGGLE_FAVORITE: 'qizuo:usage:toggleFavorite',
  /** 收藏/最近使用变更广播：主窗口与独立工具窗口共享同一份状态 */
  USAGE_CHANGED: 'qizuo:usage:changed',

  // plugins（9 个 invoke + 1 个 on）
  PLUGINS_LIST: 'qizuo:plugins:list',
  PLUGINS_SET_ENABLED: 'qizuo:plugins:setEnabled',
  PLUGINS_HAS_DATA: 'qizuo:plugins:hasData',
  PLUGINS_PLATFORM_SUPPORTED: 'qizuo:plugins:platformSupported',
  PLUGINS_IMPORT: 'qizuo:plugins:import',
  PLUGINS_UPDATE: 'qizuo:plugins:update',
  PLUGINS_REMOVE: 'qizuo:plugins:remove',
  PLUGINS_SET_TRUSTED: 'qizuo:plugins:setTrusted',
  PLUGINS_REVEAL_FOLDER: 'qizuo:plugins:revealFolder',
  PLUGINS_CHANGED: 'qizuo:plugins:changed',

  // cap / perm（4 个 invoke）
  CAP_INVOKE: 'qizuo:cap:invoke',
  PERM_LIST: 'qizuo:perm:list',
  PERM_REVOKE: 'qizuo:perm:revoke',
  PERM_RECORDS: 'qizuo:perm:records',

  // mcp（6 个 invoke）
  MCP_STATUS: 'qizuo:mcp:status',
  MCP_LIST_TOOLS: 'qizuo:mcp:listTools',
  MCP_LIST_SERVERS: 'qizuo:mcp:listServers',
  MCP_UPSERT_SERVER: 'qizuo:mcp:upsertServer',
  MCP_REMOVE_SERVER: 'qizuo:mcp:removeServer',
  MCP_TEST_SERVER: 'qizuo:mcp:testServer',

  // 事件（4 个 on）
  SEARCH_OPEN: 'qizuo:search:open',
  NAVIGATE: 'qizuo:navigate',
  TOAST: 'qizuo:toast',
  SOUND_PLAY: 'qizuo:sound:play',

  // window / shortcut（7 个 invoke + 1 个 on）
  WINDOW_OPEN_TOOL: 'qizuo:window:openTool',
  WINDOW_SELF_STATE: 'qizuo:window:selfState',
  WINDOW_MINIMIZE: 'qizuo:window:minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'qizuo:window:toggleMaximize',
  WINDOW_CLOSE: 'qizuo:window:close',
  WINDOW_STATE: 'qizuo:window:state',
  WINDOW_MAXIMIZED_CHANGED: 'qizuo:window:maximizedChanged',
  SHORTCUT_VALIDATE: 'qizuo:shortcut:validate',

  // 截图覆盖层（overlay 专用窗口，仅这两个通道）
  OVERLAY_GET: 'qizuo:overlay:get',
  OVERLAY_DONE: 'qizuo:overlay:done',

  // 权限确认弹窗（permission 专用窗口，仅这两个通道）
  PERMISSION_GET: 'qizuo:permission:get',
  PERMISSION_ANSWER: 'qizuo:permission:answer',
  PERMISSION_RESIZE: 'qizuo:permission:resize',
  PERMISSION_MOVE: 'qizuo:permission:move'
} as const

export type Channel = (typeof CH)[keyof typeof CH]

/**
 * 独立工具窗口允许调用的通道白名单（其余一律拒绝）。
 * 只放开：能力调用、只读信息、自身最近使用/收藏与权限查看；设置写入、插件管理、卸载等一律拒绝。
 */
export const STANDALONE_ALLOWED: ReadonlySet<string> = new Set<string>([
  CH.CAP_INVOKE,
  CH.APP_INFO,
  CH.APP_RESET_TOOL_DATA,
  CH.APP_CONSUME_NOTICE,
  CH.APP_RENDERER_READY,
  CH.WINDOW_SELF_STATE,
  CH.WINDOW_MINIMIZE,
  CH.WINDOW_TOGGLE_MAXIMIZE,
  CH.WINDOW_CLOSE,
  CH.WINDOW_STATE,
  CH.SETTINGS_GET,
  CH.PLUGINS_LIST,
  CH.USAGE_GET,
  CH.USAGE_RECORD,
  CH.USAGE_ROLLBACK,
  CH.USAGE_TOGGLE_FAVORITE,
  CH.PERM_LIST
])
