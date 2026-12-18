import type { CapabilityId, PlatformKey, ToastKind } from './types'
import type { McpApi } from './mcp'

export interface CapabilityRequest {
  /** 声明对象；独立工具窗口下由 main 以窗口绑定为准并忽略该字段 */
  pluginId: string
  capability: CapabilityId
  method: string
  args?: unknown[]
}

export interface StorageApi {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
  keys(): Promise<string[]>
  clear(): Promise<void>
}

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface FileOpenOptions {
  filters?: FileFilter[]
  multiple?: boolean
}

export interface OpenedFile {
  name: string
  /** 绝对路径；由主进程的系统对话框产生，插件可用于回写 / 重命名等后续操作 */
  path: string
  size: number
  data: Uint8Array
}

export interface FileSaveOptions {
  suggestedName: string
  data: Uint8Array
  mime?: string
  filters?: FileFilter[]
}

/** 只取一个保存路径（不写入内容） */
export interface FileSavePathOptions {
  suggestedName: string
  filters?: FileFilter[]
}

/** 用户选择的目录 */
export interface OpenedDirectory {
  name: string
  /** 绝对路径 */
  path: string
}

/** 用户在对话框里选中的路径（只含元信息，不读取内容） */
export interface SelectedPath {
  name: string
  /** 绝对路径 */
  path: string
  size: number
  isDirectory: boolean
  modifiedAt: number
}

export interface FileSelectOptions {
  filters?: FileFilter[]
  /** 是否允许多选（默认 true） */
  multiple?: boolean
  /** 是否允许选择目录（默认 false） */
  includeDirectories?: boolean
}

/** 目录下的一个条目 */
export interface DirEntry {
  name: string
  /** 绝对路径 */
  path: string
  isDirectory: boolean
  /** 文件字节数；目录为 0 */
  size: number
  /** 最后修改时间（毫秒时间戳）；取不到时为 0 */
  modifiedAt: number
}

export interface ListDirectoryOptions {
  /** 目录绝对路径 */
  path: string
  /** 是否递归子目录（默认 false） */
  recursive?: boolean
  /** 子目录最大深度；recursive 为 true 时默认 3 */
  maxDepth?: number
  /** 只保留扩展名在列表内的文件（不含目录），不传则不过滤 */
  extensions?: string[]
  /** 返回条目上限，默认 2000 */
  limit?: number
}

export interface RenameFileOptions {
  /** 源文件绝对路径 */
  path: string
  /** 新文件名（不含目录分隔符） */
  newName: string
  /** 目标已存在时是否覆盖（默认 false） */
  overwrite?: boolean
}

export interface WriteFileOptions {
  /** 目标文件绝对路径 */
  path: string
  data: Uint8Array
}

export interface FileApi {
  openFile(opts?: FileOpenOptions): Promise<OpenedFile | null>
  /** 另存为；成功返回保存后的绝对路径，用户取消返回 null */
  saveFile(opts: FileSaveOptions): Promise<string | null>
  /** 只弹出保存对话框取路径，不写内容；用户取消返回 null */
  chooseSavePath(opts: FileSavePathOptions): Promise<string | null>
  /** 弹窗选择一个或多个文件/目录，只返回路径元信息（不读取内容） */
  selectPaths(opts?: FileSelectOptions): Promise<SelectedPath[]>
  /** 弹出目录选择框；用户取消返回 null */
  openDirectory(): Promise<OpenedDirectory | null>
  /** 列出目录内容 */
  listDirectory(opts: ListDirectoryOptions): Promise<DirEntry[]>
  /** 重命名（同目录内改名），返回新文件的绝对路径 */
  rename(opts: RenameFileOptions): Promise<string>
  /** 写入已存在的文件路径（用于「预览后原地保存」） */
  writeFile(opts: WriteFileOptions): Promise<boolean>
  /** 在文件管理器中定位到该路径 */
  revealInFolder(path: string): Promise<boolean>
}

export interface ClipboardApi {
  readText(): Promise<string>
  writeText(text: string): Promise<void>
  /** 写入剪贴板图片（PNG dataURL；用于截图等场景） */
  writeImage(dataUrl: string): Promise<void>
}

export interface NotifyInput {
  title: string
  body?: string
  silent?: boolean
}

export interface NotificationApi {
  notify(input: NotifyInput): Promise<void>
}

export interface ShellApi {
  openExternal(url: string): Promise<void>
}

/**
 * 外部程序调用（敏感能力）。
 *
 * 宿主侧强制白名单：只允许执行宿主预先登记的可执行程序
 * （当前为 7-Zip 的 `7z.exe` 与 Everything 的 `es.exe`），
 * 插件不能自行指定任意路径的程序。
 */
export interface ProcessExecOptions {
  /** 可执行文件名（如 `7z.exe` / `es.exe`），必须命中宿主白名单 */
  command: string
  /** 参数列表 */
  args?: string[]
  /** 工作目录绝对路径 */
  cwd?: string
  /** 超时毫秒数（默认 30000） */
  timeoutMs?: number
  /**
   * 进度令牌：填了则宿主会持续解析外部程序的进度输出，
   * 插件可用 `progress(token)` 轮询、`cancel(token)` 取消。
   */
  progressToken?: string
}

export interface ProcessExecResult {
  /** 退出码；被超时终止时为非 0 */
  code: number
  stdout: string
  stderr: string
  /** 是否因超时被终止 */
  timedOut: boolean
}

/** 带进度任务的当前状态 */
export interface ProcessExecProgress {
  /** 是否仍在运行 */
  running: boolean
  /** 进度百分比 0~100；无法从输出中解析时为 -1 */
  percent: number
  /** 进度原文（如 `94% + big.bin`） */
  text: string
  /** 已结束时的退出码 */
  code?: number
  /** 已结束时的标准输出 */
  stdout?: string
  /** 已结束时的错误输出 */
  stderr?: string
  /** 是否被取消 */
  cancelled?: boolean
}

export interface ProcessApi {
  /** 执行白名单内的外部程序 */
  exec(options: ProcessExecOptions): Promise<ProcessExecResult>
  /** 查找白名单程序的实际安装路径；未安装返回 null */
  which(command: string): Promise<string | null>
  /** 查询带进度任务的当前状态；令牌不存在返回 running=false */
  progress(token: string): Promise<ProcessExecProgress>
  /** 取消带进度任务；返回是否成功取消 */
  cancel(token: string): Promise<boolean>
}

/**
 * 本机 HTTP 请求（敏感能力）。
 *
 * 仅允许访问回环地址（localhost / 127.0.0.1 / ::1），
 * 用于对接 Everything 的 HTTP Server 等本机服务。
 */
export interface LocalHttpRequestOptions {
  /** 完整 URL，必须是 http:// 且主机为回环地址 */
  url: string
  /** 请求方法，默认 GET */
  method?: string
  /** 超时毫秒数（默认 8000） */
  timeoutMs?: number
}

export interface LocalHttpResponse {
  status: number
  body: string
  /** 响应头（键为小写） */
  headers: Record<string, string>
}

export interface LocalHttpApi {
  request(options: LocalHttpRequestOptions): Promise<LocalHttpResponse>
}

/**
 * Everything 索引查询（敏感能力）。
 *
 * 直接调用官方 Everything SDK（Everything64.dll），
 * 无需启动 Everything 的 HTTP 服务器，也无需额外的命令行工具。
 * 前提：本机已安装并正在运行 Everything 主程序。
 */
export interface EverythingQueryOptions {
  /** Everything 搜索语法表达式，如 `ext:md report` */
  search: string
  /** 最多返回多少条，默认 200 */
  limit?: number
}

export interface EverythingFileHit {
  /** 完整路径 */
  path: string
  /** 文件名 */
  name: string
  /** 所在目录 */
  folder: string
  /** 字节数（Everything 未提供时为 0） */
  size: number
  /** 修改时间（ISO 字符串；Everything 未提供时为空） */
  modified: string
  /** 类型：file / folder */
  type: 'file' | 'folder'
}

export interface EverythingQueryResult {
  /** 本次返回的条数 */
  hits: EverythingFileHit[]
  /** 命中的总条数（可能大于 hits.length） */
  total: number
}

export interface EverythingApi {
  /** 查询本机 Everything 索引；Everything 未运行时抛出 AppError */
  query(options: EverythingQueryOptions): Promise<EverythingQueryResult>
}

export interface SystemInfo {
  platform: PlatformKey
  appVersion: string
  locale: string
  isPackaged: boolean
}

export interface SystemInfoApi {
  get(): Promise<SystemInfo>
}

/** 屏幕快照（取色能力返回） */
export interface ScreenSnapshot {
  /** PNG 的 dataURL */
  dataUrl: string
  width: number
  height: number
}

export interface ScreenSnapshotOptions {
  /**
   * 抓取前临时隐藏本应用的所有窗口。
   *
   * Chromium 的 EyeDropper 在 Electron 里只能取到当前 web contents 内的颜色；
   * 而桌面抓屏会把本应用窗口一起拍进去，导致「窗口外」的区域被自己的界面盖住。
   * 置为 true 后，宿主会先把窗口隐藏、等系统重绘，再抓屏并恢复窗口，
   * 这样截图里就是纯粹的桌面与其他应用，取色范围才真正覆盖屏幕外部。
   */
  hideWindows?: boolean
  /** 隐藏窗口后等待系统重绘的毫秒数（默认 250，可按需覆盖） */
  hideDelayMs?: number
}

export interface ScreenColorApi {
  /** 截取鼠标所在显示器的画面，用于取色 */
  snapshot(options?: ScreenSnapshotOptions): Promise<ScreenSnapshot>
}

/* ----------------------------- 局域网传输（敏感能力） ----------------------------- */

/** 本机网络信息 */
export interface LanLocalInfo {
  /** 主机名 */
  hostname: string
  /** 局域网 IPv4 地址列表（不含回环） */
  ips: string[]
}

/** 共享的一个条目 */
export interface LanSharedEntry {
  /** 完整路径 */
  path: string
  /** 显示名 */
  name: string
  /** 字节数（目录为其内容总大小，遍历失败为 0） */
  size: number
  isDirectory: boolean
}

/** 收到的一个文件 */
export interface LanReceivedEntry {
  /** 保存到的完整路径 */
  path: string
  /** 文件名 */
  name: string
  /** 字节数 */
  size: number
  /** 来源 IP（取不到为空串） */
  from: string
  /** 接收时间（毫秒时间戳） */
  receivedAt: number
}

/** 一个可访问地址（对应一个网卡） */
export interface LanShareUrl {
  /** 完整访问地址（含共享令牌） */
  url: string
  /** 该地址所属网卡的 IPv4 */
  ip: string
  /** 网卡名称（如「以太网」「WLAN」） */
  iface: string
}

export interface LanShareOptions {
  /** 要共享的文件 / 文件夹绝对路径（必须来自 file 能力弹窗选择的已授权路径） */
  paths: string[]
  /** 是否允许对方上传文件到本机（默认 false） */
  allowUpload?: boolean
  /** 上传文件的保存目录（allowUpload 为 true 时建议提供；默认数据目录下的 lan-receive） */
  saveDir?: string
  /** 服务端口（默认 0 由系统自动分配） */
  port?: number
}

export interface LanShareState {
  running: boolean
  /** 实际监听端口 */
  port: number
  /** 共享令牌（也是工具箱之间直传的连接码） */
  token: string
  /** 局域网内可访问的地址列表 */
  urls: LanShareUrl[]
  allowUpload: boolean
  /** 上传保存目录 */
  saveDir: string
  /** 当前共享的条目 */
  shared: LanSharedEntry[]
  /** 本次会话收到的文件 */
  received: LanReceivedEntry[]
}

/** 通过 UDP 广播发现的其他工具箱实例 */
export interface LanPeer {
  ip: string
  /** 对方共享服务端口 */
  port: number
  /** 对方主机名 */
  name: string
  /** 对方工具箱版本 */
  version: string
}

export interface LanSendOptions {
  /** 对方地址（IPv4 或主机名） */
  host: string
  /** 对方共享服务端口 */
  port: number
  /** 对方的连接码（对方共享面板里显示的令牌） */
  token: string
  /** 要发送的文件绝对路径（必须来自 file 能力弹窗选择的已授权路径） */
  paths: string[]
}

export interface LanSendFileResult {
  path: string
  name: string
  ok: boolean
  /** 失败原因（ok 为 false 时有值） */
  error?: string
}

export interface LanSendResult {
  /** 是否全部成功 */
  ok: boolean
  results: LanSendFileResult[]
}

/**
 * 局域网传输（敏感能力）。
 *
 * 宿主在 main 进程内置一个带令牌的 HTTP 共享服务：
 * - 共享：局域网内任意设备用浏览器打开地址即可下载共享的文件（也可上传，需开启）；
 * - 指定直传：对方也装了 Qizuo 工具箱并开启共享时，可按「地址 + 连接码」直传。
 * 路径必须经过 file 能力的系统弹窗选择（PathGrant 校验），插件不能指定任意路径。
 */
export interface LanTransferApi {
  /** 本机主机名与局域网 IPv4 列表（只读本机，无需授权确认） */
  getLocalInfo(): Promise<LanLocalInfo>
  /** 当前共享状态（只读本机，无需授权确认） */
  shareState(): Promise<LanShareState>
  /** 开启共享（首次调用会弹窗确认「局域网传输」能力） */
  startShare(options: LanShareOptions): Promise<LanShareState>
  /** 停止共享 */
  stopShare(): Promise<void>
  /** 广播发现局域网内正在共享的其他工具箱实例 */
  discoverPeers(timeoutMs?: number): Promise<LanPeer[]>
  /** 直传文件到指定工具箱实例 */
  sendToPeer(options: LanSendOptions): Promise<LanSendResult>
}

export interface ToolLogger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export interface ToolUi {
  toast(message: string, kind?: ToastKind): void
}

export interface ToolContext {
  readonly pluginId: string
  readonly storage: StorageApi
  readonly file: FileApi
  readonly clipboard: ClipboardApi
  readonly notification: NotificationApi
  readonly shell: ShellApi
  readonly systemInfo: SystemInfoApi
  readonly screenColor: ScreenColorApi
  /** 调用外部 MCP server 的工具（需在 manifest 声明 `mcp` 能力，敏感能力首次会弹窗确认） */
  readonly mcp: McpApi
  /** 执行宿主白名单内的外部程序（敏感能力） */
  readonly process: ProcessApi
  /** 访问本机 HTTP 服务（仅回环地址，敏感能力） */
  readonly localHttp: LocalHttpApi
  /** 查询本机 Everything 文件索引（敏感能力） */
  readonly everything: EverythingApi
  /** 局域网传文件：共享给浏览器访问 / 直传给其他工具箱实例（敏感能力） */
  readonly lan: LanTransferApi
  readonly logger: ToolLogger
  readonly ui: ToolUi
}

/** 本地插件入口模块（ESM，纯 JS 可直接编写） */
export interface LocalPluginModule {
  mount(el: HTMLElement, ctx: ToolContext): void | Promise<void>
  unmount?(): void
  activate?(ctx: ToolContext): void | Promise<void>
  deactivate?(): void
}

export class PermissionDeniedError extends Error {
  readonly code = 'PERMISSION_DENIED' as const
  constructor(
    public readonly capability: CapabilityId,
    message: string
  ) {
    super(message)
    this.name = 'PermissionDeniedError'
  }
}
