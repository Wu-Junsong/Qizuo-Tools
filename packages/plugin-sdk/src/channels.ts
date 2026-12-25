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
  PERMISSION_MOVE: 'qizuo:permission:move',

  // 屏幕录制（内置工具专用内部通道，不走能力权限模型）：
  // 主窗口与独立工具窗口可调；覆盖窗/权限窗会被守卫拒绝（见 ipc/guard.ts）
  RECORD_GET_SOURCES: 'qizuo:record:getSources',
  RECORD_START: 'qizuo:record:start',
  RECORD_WRITE_CHUNK: 'qizuo:record:writeChunk',
  RECORD_STOP: 'qizuo:record:stop',
  RECORD_ABORT: 'qizuo:record:abort',
  RECORD_LIST: 'qizuo:record:list',
  RECORD_SAVE_AS: 'qizuo:record:saveAs',
  RECORD_FRAME_SHOW: 'qizuo:record:frameShow',
  RECORD_FRAME_HIDE: 'qizuo:record:frameHide',
  /** 插件 View 发起区域选择覆盖窗；结果（源 id + 框选矩形）经同一 Promise 回传 */
  RECORD_REGION_START: 'qizuo:record:regionStart',
  /** 区域选择覆盖窗提交框选结果（仅覆盖窗可调，见 ipc/guard.ts OVERLAY_ALLOWED） */
  RECORD_REGION_DONE: 'qizuo:record:regionDone',

  // 吸附胶囊日历（屏幕边缘胶囊 + 点击弹出面板；主窗口工具页开关面板）：
  // TOGGLE / STATE 由主窗口调用；MOVE / MODE 仅日历窗口可调（日历窗口复用 kind='overlay'，
  // 走 guard.ts 的 OVERLAY_ALLOWED 白名单）
  CALENDAR_TOGGLE: 'qizuo:calendar:toggle',
  CALENDAR_STATE: 'qizuo:calendar:state',
  /** 日历窗口按位移增量移动自身（透明窗体拖拽失效，走 PermissionDialog 同款手动模式） */
  CALENDAR_MOVE: 'qizuo:calendar:move',
  /** 日历窗口切换胶囊/面板模式（主进程调整窗口尺寸并按边缘吸附定位） */
  CALENDAR_MODE: 'qizuo:calendar:mode',

  // 日程附件（渲染层不能直接写盘，经主进程落到附件目录；仅日历相关窗口可调）：
  // 附件按日程 id 分文件夹存储 attachments/<itemId>/<name>，安装目录不可写时回退 userData
  CALENDAR_ATTACHMENT_SAVE: 'qizuo:calendar:attachment:save',
  CALENDAR_ATTACHMENT_OPEN: 'qizuo:calendar:attachment:open',
  CALENDAR_ATTACHMENT_DELETE: 'qizuo:calendar:attachment:delete',

  // 日程到点桌面提醒弹窗（独立置顶小窗口，非软件内弹窗）：
  // SHOW 由检测到响铃的渲染层窗口调用；GET / CLOSE 仅提醒弹窗窗口自身可调
  CALENDAR_REMINDER_SHOW: 'qizuo:calendar:reminder:show',
  CALENDAR_REMINDER_GET: 'qizuo:calendar:reminder:get',
  CALENDAR_REMINDER_CLOSE: 'qizuo:calendar:reminder:close'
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
  CH.PERM_LIST,
  // 桌面日历：日程附件读写（主窗口与独立工具窗口的插件 View 都可调）
  CH.CALENDAR_ATTACHMENT_SAVE,
  CH.CALENDAR_ATTACHMENT_OPEN,
  CH.CALENDAR_ATTACHMENT_DELETE,
  // 桌面日历：到点桌面提醒弹窗（检测响铃的渲染层窗口都可触发）
  CH.CALENDAR_REMINDER_SHOW,
  // 屏幕录制：主窗口与独立工具窗口（内置插件 View 所在渲染层）都可调
  CH.RECORD_GET_SOURCES,
  CH.RECORD_START,
  CH.RECORD_WRITE_CHUNK,
  CH.RECORD_STOP,
  CH.RECORD_ABORT,
  CH.RECORD_LIST,
  CH.RECORD_SAVE_AS,
  CH.RECORD_FRAME_SHOW,
  CH.RECORD_FRAME_HIDE,
  CH.RECORD_REGION_START
])
