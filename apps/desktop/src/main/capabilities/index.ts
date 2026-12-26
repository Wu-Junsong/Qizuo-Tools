import {
  AppError,
  isCapabilityId,
  type CapabilityRequest,
  type BrowserOption,
  type DirEntry,
  type FileOpenOptions,
  type FileSaveOptions,
  type FileSavePathOptions,
  type FileSelectOptions,
  type FileFilter,
  type IisExecResult,
  type LanLocalInfo,
  type LanPeer,
  type LanSendOptions,
  type LanSendResult,
  type LanShareOptions,
  type LanShareState,
  type ListDirectoryOptions,
  type LocalHttpRequestOptions,
  type LocalHttpResponse,
  type McpCallRequest,
  type McpServerState,
  type McpToolResult,
  type NotifyInput,
  type OpenedDirectory,
  type OpenedFile,
  type ProcessExecOptions,
  type ProcessExecProgress,
  type ProcessExecResult,
  type RenameFileOptions,
  type ScreenSnapshot,
  type ScreenSnapshotOptions,
  type SelectedPath,
  type SystemInfo,
  type WriteFileOptions
} from '@qizuo/plugin-sdk'
import type { PermissionService, CallerWindowMeta } from '../services/permission-service'
import type { PluginStorage } from '../services/plugin-storage'

/** 各能力的宿主实现（main 提供 Electron 版本，测试可注入假实现）。 */
export interface CapabilityHandlers {
  openFile(opts: FileOpenOptions | undefined): Promise<OpenedFile | null>
  saveFile(opts: FileSaveOptions): Promise<string | null>
  /** 只取保存路径，不写内容 */
  chooseSavePath(opts: FileSavePathOptions): Promise<string | null>
  /** 弹窗选择文件/目录（只返回元信息） */
  selectPaths(opts: FileSelectOptions | undefined): Promise<SelectedPath[]>
  /** 弹窗选择目录 */
  openDirectory(): Promise<OpenedDirectory | null>
  /** 列出目录内容 */
  listDirectory(opts: ListDirectoryOptions): Promise<DirEntry[]>
  /** 确保目录存在（递归创建，路径需已授权） */
  ensureDirectory(dir: string): Promise<boolean>
  /** 重命名文件 */
  renameFile(opts: RenameFileOptions): Promise<string>
  /** 写入已授权的路径 */
  writeFileTo(opts: WriteFileOptions): Promise<boolean>
  /** 在文件管理器中定位 */
  revealInFolder(path: string): Promise<boolean>
  readClipboard(): Promise<string>
  writeClipboard(text: string): Promise<void>
  /** 写入剪贴板图片（PNG dataURL，截图插件用） */
  writeClipboardImage(dataUrl: string): Promise<void>
  notify(input: NotifyInput): void
  openExternal(url: string): Promise<void>
  /** 用系统默认方式打开本地路径（目录在资源管理器中打开），失败抛错 */
  openPath(path: string): Promise<boolean>
  /** 探测本机已安装浏览器 */
  listBrowsers(): Promise<BrowserOption[]>
  /** 用指定浏览器打开网址（browserId 由宿主探测结果决定，插件不能传路径） */
  openExternalWith(url: string, browserId: string): Promise<void>
  systemInfo(): SystemInfo
  snapshotScreen(options?: ScreenSnapshotOptions, callerWindowId?: number): Promise<ScreenSnapshot>
  /** 微信式交互截图：全屏覆盖层框选，返回所选区域 dataURL；取消为 null */
  captureInteractive(callerWindowId?: number): Promise<string | null>
  /** 微信式放大镜取色：全屏覆盖层单击取色，返回 HEX；取消为 null */
  pickColor(callerWindowId?: number): Promise<string | null>
  /** 列出外部 MCP server（插件用） */
  listMcpServers(): Promise<McpServerState[]>
  /** 调用外部 MCP server 的工具（插件用） */
  callMcpTool(request: McpCallRequest): Promise<McpToolResult>
  /** 查找白名单外部程序路径 */
  whichExecutable(command: string): Promise<string | null>
  /** 执行白名单外部程序 */
  execProcess(options: ProcessExecOptions): Promise<ProcessExecResult>
  /** 查询带进度任务状态 */
  execProgress(token: string): Promise<ProcessExecProgress>
  /** 取消带进度任务 */
  cancelProcess(token: string): Promise<boolean>
  /** 本机（回环地址）HTTP 请求 */
  localHttpRequest(options: LocalHttpRequestOptions): Promise<LocalHttpResponse>
  /** 局域网传输：本机网络信息 */
  lanGetLocalInfo(): Promise<LanLocalInfo>
  /** 局域网传输：当前共享状态 */
  lanShareState(): Promise<LanShareState>
  /** 局域网传输：开启共享（paths 需已授权） */
  lanStartShare(options: LanShareOptions): Promise<LanShareState>
  /** 局域网传输：停止共享 */
  lanStopShare(): Promise<void>
  /** 局域网传输：广播发现其他工具箱实例 */
  lanDiscoverPeers(timeoutMs?: number): Promise<LanPeer[]>
  /** 局域网传输：直传到对方工具箱（paths 需已授权） */
  lanSendToPeer(options: LanSendOptions): Promise<LanSendResult>
  /** IIS 管理：执行 IIS 管理 PowerShell 脚本（仅 Windows） */
  iisExecScript(script: string, timeoutMs?: number, elevate?: boolean): Promise<IisExecResult>
}

export interface CapabilityDispatcherDeps {
  permissions: PermissionService
  storage: PluginStorage
  handlers: CapabilityHandlers
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseRequest(payload: unknown): CapabilityRequest {
  if (!isRecord(payload)) throw new AppError('INVALID_ARG', '能力请求格式不正确')
  const { capability, method, args, pluginId } = payload
  if (!isCapabilityId(capability)) throw new AppError('INVALID_ARG', '未知的能力类型')
  if (typeof method !== 'string' || method.length === 0) throw new AppError('INVALID_ARG', '缺少方法名')
  if (args !== undefined && !Array.isArray(args)) throw new AppError('INVALID_ARG', '参数列表必须是数组')
  return {
    pluginId: typeof pluginId === 'string' ? pluginId : '',
    capability,
    method,
    args: (args as unknown[] | undefined) ?? []
  }
}

/** 所有插件能力的唯一入口：先鉴权，再按能力分发。 */
export class CapabilityDispatcher {
  constructor(private readonly deps: CapabilityDispatcherDeps) {}

  async invoke(
    meta: CallerWindowMeta | null | undefined,
    payload: unknown,
    callerWindowId?: number
  ): Promise<unknown> {
    const req = parseRequest(payload)
    // 双形态解析 + 裁决（storage 的 pluginId 必须取解析结果，不能信任载荷）
    const pluginId = await this.deps.permissions.authorize(
      meta,
      req.pluginId,
      req.capability,
      req.method
    )
    const args = req.args ?? []

    switch (req.capability) {
      case 'storage':
        return this.invokeStorage(pluginId, req.method, args)
      case 'file':
        return this.invokeFile(req.method, args)
      case 'clipboard':
        return this.invokeClipboard(req.method, args)
      case 'notification':
        return this.invokeNotification(args)
      case 'shell':
        return this.invokeShell(req.method, args)
      case 'systemInfo': {
        if (req.method !== 'get') throw new AppError('NOT_FOUND', '不支持的能力方法')
        return this.deps.handlers.systemInfo()
      }
      case 'screenColor': {
        if (req.method === 'snapshot') {
          const opts = isRecord(args[0]) ? (args[0] as unknown as ScreenSnapshotOptions) : undefined
          return this.deps.handlers.snapshotScreen(opts, callerWindowId)
        }
        if (req.method === 'capture') {
          return this.deps.handlers.captureInteractive(callerWindowId)
        }
        if (req.method === 'pickColor') {
          return this.deps.handlers.pickColor(callerWindowId)
        }
        throw new AppError('NOT_FOUND', '不支持的能力方法')
      }
      case 'mcp': {
        if (req.method === 'listServers') return this.deps.handlers.listMcpServers()
        if (req.method === 'callTool') {
          const payload = args[0]
          if (!isRecord(payload)) throw new AppError('INVALID_ARG', 'MCP 调用参数不合法')
          const serverId = typeof payload.serverId === 'string' ? payload.serverId : ''
          const tool = typeof payload.tool === 'string' ? payload.tool : ''
          if (!serverId || !tool) throw new AppError('INVALID_ARG', 'MCP 调用缺少 serverId 或 tool')
          const toolArgs = isRecord(payload.arguments) ? payload.arguments : {}
          return this.deps.handlers.callMcpTool({ serverId, tool, arguments: toolArgs })
        }
        throw new AppError('NOT_FOUND', '不支持的 MCP 能力方法')
      }
      case 'process': {
        if (req.method === 'which') {
          const command = args[0]
          if (typeof command !== 'string' || !command) {
            throw new AppError('INVALID_ARG', '缺少程序名')
          }
          return this.deps.handlers.whichExecutable(command)
        }
        if (req.method === 'exec') {
          const opts = args[0]
          if (!isRecord(opts) || typeof opts.command !== 'string') {
            throw new AppError('INVALID_ARG', '执行参数不合法')
          }
          const execOpts: ProcessExecOptions = { command: opts.command }
          if (Array.isArray(opts.args)) {
            execOpts.args = opts.args.filter((a): a is string => typeof a === 'string')
          }
          if (typeof opts.cwd === 'string') execOpts.cwd = opts.cwd
          if (typeof opts.timeoutMs === 'number') execOpts.timeoutMs = opts.timeoutMs
          if (typeof opts.progressToken === 'string') execOpts.progressToken = opts.progressToken
          return this.deps.handlers.execProcess(execOpts)
        }
        if (req.method === 'progress') {
          const token = args[0]
          if (typeof token !== 'string' || !token.trim()) {
            throw new AppError('INVALID_ARG', '缺少进度令牌')
          }
          return this.deps.handlers.execProgress(token)
        }
        if (req.method === 'cancel') {
          const token = args[0]
          if (typeof token !== 'string' || !token.trim()) {
            throw new AppError('INVALID_ARG', '缺少进度令牌')
          }
          return this.deps.handlers.cancelProcess(token)
        }
        throw new AppError('NOT_FOUND', '不支持的外部程序方法')
      }
      case 'localHttp': {
        if (req.method !== 'request') throw new AppError('NOT_FOUND', '不支持的本机请求方法')
        const opts = args[0]
        if (!isRecord(opts) || typeof opts.url !== 'string') {
          throw new AppError('INVALID_ARG', '请求参数不合法')
        }
        const reqOpts: LocalHttpRequestOptions = { url: opts.url }
        if (typeof opts.method === 'string') reqOpts.method = opts.method
        if (typeof opts.timeoutMs === 'number') reqOpts.timeoutMs = opts.timeoutMs
        return this.deps.handlers.localHttpRequest(reqOpts)
      }
      case 'lan': {
        switch (req.method) {
          case 'getLocalInfo':
            return this.deps.handlers.lanGetLocalInfo()
          case 'shareState':
            return this.deps.handlers.lanShareState()
          case 'startShare': {
            const opts = args[0]
            if (!isRecord(opts) || !Array.isArray(opts.paths)) {
              throw new AppError('INVALID_ARG', '共享参数不合法')
            }
            const shareOpts: LanShareOptions = { paths: opts.paths.filter((p): p is string => typeof p === 'string') }
            if (opts.allowUpload === true) shareOpts.allowUpload = true
            if (typeof opts.saveDir === 'string') shareOpts.saveDir = opts.saveDir
            if (typeof opts.port === 'number') shareOpts.port = opts.port
            return this.deps.handlers.lanStartShare(shareOpts)
          }
          case 'stopShare':
            return this.deps.handlers.lanStopShare()
          case 'discoverPeers': {
            const timeout = typeof args[0] === 'number' ? args[0] : undefined
            return this.deps.handlers.lanDiscoverPeers(timeout)
          }
          case 'sendToPeer': {
            const opts = args[0]
            if (!isRecord(opts) || typeof opts.host !== 'string' || !Array.isArray(opts.paths)) {
              throw new AppError('INVALID_ARG', '直传参数不合法')
            }
            const sendOpts: LanSendOptions = {
              host: opts.host,
              port: typeof opts.port === 'number' ? opts.port : 0,
              token: typeof opts.token === 'string' ? opts.token : '',
              paths: opts.paths.filter((p): p is string => typeof p === 'string')
            }
            return this.deps.handlers.lanSendToPeer(sendOpts)
          }
          default:
            throw new AppError('NOT_FOUND', '不支持的局域网传输方法')
        }
      }
      case 'iis': {
        if (req.method !== 'execScript') throw new AppError('NOT_FOUND', '不支持的 IIS 管理方法')
        const script = args[0]
        if (typeof script !== 'string' || !script.trim()) {
          throw new AppError('INVALID_ARG', '缺少 IIS 管理脚本')
        }
        const timeout = typeof args[1] === 'number' ? args[1] : undefined
        const elevate = args[2] === true
        return this.deps.handlers.iisExecScript(script, timeout, elevate)
      }
      default:
        throw new AppError('PLATFORM_UNSUPPORTED', '该能力暂未开放')
    }
  }

  private invokeStorage(pluginId: string, method: string, args: unknown[]): unknown {
    switch (method) {
      case 'get':
        return this.deps.storage.get(pluginId, String(args[0] ?? '')) ?? null
      case 'set':
        this.deps.storage.set(pluginId, String(args[0] ?? ''), args[1])
        return true
      case 'remove':
        this.deps.storage.remove(pluginId, String(args[0] ?? ''))
        return true
      case 'keys':
        return this.deps.storage.keys(pluginId)
      case 'clear':
        this.deps.storage.clear(pluginId)
        return true
      default:
        throw new AppError('NOT_FOUND', '不支持的存储方法')
    }
  }

  private async invokeFile(method: string, args: unknown[]): Promise<unknown> {
    if (method === 'openFile') {
      const opts = isRecord(args[0]) ? (args[0] as unknown as FileOpenOptions) : undefined
      return this.deps.handlers.openFile(opts)
    }
    if (method === 'saveFile') {
      const opts = args[0]
      if (!isRecord(opts) || typeof opts.suggestedName !== 'string' || !(opts.data instanceof Uint8Array)) {
        throw new AppError('INVALID_ARG', '保存文件参数不合法')
      }
      return this.deps.handlers.saveFile(opts as unknown as FileSaveOptions)
    }
    if (method === 'selectPaths') {
      const opts = isRecord(args[0]) ? (args[0] as unknown as FileSelectOptions) : undefined
      return this.deps.handlers.selectPaths(opts)
    }
    if (method === 'chooseSavePath') {
      const opts = args[0]
      if (!isRecord(opts) || typeof opts.suggestedName !== 'string') {
        throw new AppError('INVALID_ARG', '保存路径参数不合法')
      }
      const pathOpts: FileSavePathOptions = { suggestedName: opts.suggestedName }
      if (Array.isArray(opts.filters)) {
        pathOpts.filters = opts.filters.filter((f): f is FileFilter => isRecord(f))
      }
      return this.deps.handlers.chooseSavePath(pathOpts)
    }
    if (method === 'openDirectory') {
      return this.deps.handlers.openDirectory()
    }
    if (method === 'listDirectory') {
      const opts = args[0]
      if (!isRecord(opts) || typeof opts.path !== 'string') {
        throw new AppError('INVALID_ARG', '目录路径不合法')
      }
      const listOpts: ListDirectoryOptions = { path: opts.path }
      if (typeof opts.recursive === 'boolean') listOpts.recursive = opts.recursive
      if (typeof opts.maxDepth === 'number') listOpts.maxDepth = opts.maxDepth
      if (typeof opts.limit === 'number') listOpts.limit = opts.limit
      if (Array.isArray(opts.extensions)) {
        listOpts.extensions = opts.extensions.filter((e): e is string => typeof e === 'string')
      }
      return this.deps.handlers.listDirectory(listOpts)
    }
    if (method === 'ensureDirectory') {
      const dir = args[0]
      if (typeof dir !== 'string' || !dir.trim()) {
        throw new AppError('INVALID_ARG', '缺少目录路径')
      }
      return this.deps.handlers.ensureDirectory(dir)
    }
    if (method === 'rename') {
      const opts = args[0]
      if (!isRecord(opts) || typeof opts.path !== 'string' || typeof opts.newName !== 'string') {
        throw new AppError('INVALID_ARG', '重命名参数不合法')
      }
      const renameOpts: RenameFileOptions = { path: opts.path, newName: opts.newName }
      if (typeof opts.overwrite === 'boolean') renameOpts.overwrite = opts.overwrite
      return this.deps.handlers.renameFile(renameOpts)
    }
    if (method === 'writeFile') {
      const opts = args[0]
      if (
        !isRecord(opts) ||
        typeof opts.path !== 'string' ||
        !(opts.data instanceof Uint8Array)
      ) {
        throw new AppError('INVALID_ARG', '写入文件参数不合法')
      }
      return this.deps.handlers.writeFileTo(opts as unknown as WriteFileOptions)
    }
    if (method === 'revealInFolder') {
      const target = args[0]
      if (typeof target !== 'string' || !target) {
        throw new AppError('INVALID_ARG', '缺少路径')
      }
      return this.deps.handlers.revealInFolder(target)
    }
    throw new AppError('NOT_FOUND', '不支持的文件方法')
  }

  private async invokeClipboard(method: string, args: unknown[]): Promise<unknown> {
    if (method === 'readText') return this.deps.handlers.readClipboard()
    if (method === 'writeText') {
      if (typeof args[0] !== 'string') throw new AppError('INVALID_ARG', '剪贴板内容必须是文本')
      await this.deps.handlers.writeClipboard(args[0])
      return true
    }
    if (method === 'writeImage') {
      if (typeof args[0] !== 'string' || !args[0].startsWith('data:image/')) {
        throw new AppError('INVALID_ARG', '剪贴板图片必须是 data:image/ 开头的 dataURL')
      }
      await this.deps.handlers.writeClipboardImage(args[0])
      return true
    }
    throw new AppError('NOT_FOUND', '不支持的剪贴板方法')
  }

  private invokeNotification(args: unknown[]): unknown {
    const input = args[0]
    if (!isRecord(input) || typeof input.title !== 'string' || input.title.length === 0) {
      throw new AppError('INVALID_ARG', '通知标题不能为空')
    }
    const notifyInput: NotifyInput = { title: input.title }
    if (typeof input.body === 'string') notifyInput.body = input.body
    if (typeof input.silent === 'boolean') notifyInput.silent = input.silent
    this.deps.handlers.notify(notifyInput)
    return true
  }

  private async invokeShell(method: string, args: unknown[]): Promise<unknown> {
    // 打开本地路径：目录交给文件管理器，文件交给关联程序
    if (method === 'openPath') {
      const target = args[0]
      if (typeof target !== 'string' || target.trim().length === 0) {
        throw new AppError('INVALID_ARG', '路径不能为空')
      }
      return this.deps.handlers.openPath(target.trim())
    }
    if (method === 'listBrowsers') return this.deps.handlers.listBrowsers()
    const url = args[0]
    if (typeof url !== 'string') throw new AppError('INVALID_ARG', '链接必须是字符串')
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new AppError('PERMISSION_DENIED', '仅支持打开 http/https 链接')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError('PERMISSION_DENIED', '仅支持打开 http/https 链接')
    }
    // 指定浏览器打开：browserId 必须是宿主探测到的标识，插件无法传可执行文件路径
    if (method === 'openExternalWith') {
      const browserId = args[1]
      if (typeof browserId !== 'string' || browserId.length === 0) {
        throw new AppError('INVALID_ARG', '浏览器标识不能为空')
      }
      await this.deps.handlers.openExternalWith(parsed.toString(), browserId)
      return true
    }
    if (method !== 'openExternal') throw new AppError('NOT_FOUND', '不支持的能力方法')
    await this.deps.handlers.openExternal(parsed.toString())
    return true
  }
}
