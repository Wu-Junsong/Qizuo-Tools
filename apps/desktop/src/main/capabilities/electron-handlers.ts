import { app, clipboard, dialog, shell } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { readdir, rename as renamePath, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { promisify } from 'node:util'
import { basename, dirname, extname, join } from 'node:path'
import {
  AppError,
  type BrowserOption,
  type DirEntry,
  type LanLocalInfo,
  type LanPeer,
  type LanSendOptions,
  type LanSendResult,
  type LanShareOptions,
  type LanShareState,
  type FileOpenOptions,
  type FileSaveOptions,
  type FileSavePathOptions,
  type FileSelectOptions,
  type IisExecResult,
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
import type { Logger } from '../shared/logger'
import type { CapabilityHandlers } from './index'
import { isAllowedExternalTool, resolveExternalTool } from './external-tools'
import { runIisScript } from './iis-runner'
import { captureAllDisplays } from './screen-capture'
import { PathGrantRegistry } from './path-grants'
import type { LanTransferService } from '../services/lan-transfer-service'
import type { ScreenshotOverlayService } from '../services/screenshot-overlay'

export interface ElectronHandlerDeps {
  logger: Logger
  notify(input: NotifyInput): void
  /** 抓屏前隐藏本应用窗口（不传则不隐藏） */
  hideWindows?(): void
  /** 抓屏后恢复窗口（focusWindowId 指定要重新聚焦的窗口） */
  showWindows?(focusWindowId?: number): void
  /** 外部 MCP server 管理（插件通过 mcp 能力调用） */
  mcp?: {
    listServers(): Promise<McpServerState[]>
    callTool(request: McpCallRequest): Promise<McpToolResult>
  }
  /** 局域网共享 / 直传服务（插件通过 lan 能力调用） */
  lan?: LanTransferService
  /** 微信式交互截图服务（screenColor.capture） */
  screenshotOverlay: ScreenshotOverlayService
}

/** 隐藏窗口后等待系统重绘的默认时长（毫秒） */
const DEFAULT_CAPTURE_DELAY_MS = 250

/** 外部程序默认超时（毫秒） */
const DEFAULT_EXEC_TIMEOUT_MS = 30_000
/** 本机 HTTP 默认超时（毫秒） */
const DEFAULT_HTTP_TIMEOUT_MS = 8_000
/** 允许访问的回环主机名 */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

/** Electron 实现的能力处理器（main 侧） */
export function createElectronCapabilityHandlers(deps: ElectronHandlerDeps): CapabilityHandlers {
  // 用户在系统对话框里授权过的路径集合
  const grants = new PathGrantRegistry()

  return {
    async openFile(opts: FileOpenOptions | undefined): Promise<OpenedFile | null> {
      const result = await dialog.showOpenDialog({
        title: '选择文件',
        properties: ['openFile'],
        ...(opts?.filters ? { filters: opts.filters } : {})
      })
      const filePath = result.filePaths[0]
      if (result.canceled || !filePath) return null
      const data = readFileSync(filePath)
      grants.grant(filePath)
      grants.grantParentOf(filePath)
      return {
        name: basename(filePath),
        path: filePath,
        size: data.byteLength,
        data: new Uint8Array(data)
      }
    },

    async saveFile(opts: FileSaveOptions): Promise<string | null> {
      const result = await dialog.showSaveDialog({
        title: '保存文件',
        defaultPath: opts.suggestedName,
        ...(opts.filters ? { filters: opts.filters } : {})
      })
      if (result.canceled || !result.filePath) return null
      writeFileSync(result.filePath, Buffer.from(opts.data))
      grants.grant(result.filePath)
      return result.filePath
    },

    async chooseSavePath(opts: FileSavePathOptions): Promise<string | null> {
      const result = await dialog.showSaveDialog({
        title: '选择保存位置',
        defaultPath: opts.suggestedName,
        ...(opts.filters ? { filters: opts.filters } : {})
      })
      if (result.canceled || !result.filePath) return null
      grants.grant(result.filePath)
      return result.filePath
    },

    async selectPaths(opts: FileSelectOptions | undefined): Promise<SelectedPath[]> {
      const includeDirectories = opts?.includeDirectories === true
      const multiple = opts?.multiple !== false
      const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> = includeDirectories
        ? ['openDirectory', 'multiSelections']
        : ['openFile', ...(multiple ? (['multiSelections'] as const) : [])]
      const result = await dialog.showOpenDialog({
        title: includeDirectories ? '选择文件夹' : '选择文件',
        properties,
        ...(opts?.filters ? { filters: opts.filters } : {})
      })
      if (result.canceled) return []
      const selected: SelectedPath[] = []
      for (const p of result.filePaths) {
        let size = 0
        let modifiedAt = 0
        let isDirectory = false
        try {
          const st = await stat(p)
          isDirectory = st.isDirectory()
          size = st.isFile() ? st.size : 0
          modifiedAt = st.mtimeMs
        } catch {
          // 读不到元信息时按普通文件处理
        }
        grants.grant(p)
        grants.grantParentOf(p)
        selected.push({ name: basename(p), path: p, size, isDirectory, modifiedAt })
      }
      return selected
    },

    async openDirectory(): Promise<OpenedDirectory | null> {
      const result = await dialog.showOpenDialog({
        title: '选择文件夹',
        properties: ['openDirectory']
      })
      const dirPath = result.filePaths[0]
      if (result.canceled || !dirPath) return null
      grants.grant(dirPath)
      return { name: basename(dirPath), path: dirPath }
    },

    async listDirectory(opts: ListDirectoryOptions): Promise<DirEntry[]> {
      const root = typeof opts?.path === 'string' ? opts.path : ''
      if (!root) throw new AppError('INVALID_ARG', '缺少目录路径')
      if (!grants.isGranted(root)) {
        throw new AppError('PERMISSION_DENIED', '该目录不在用户授权范围内，请先通过「选择文件夹」授权')
      }
      const limit = Math.min(Math.max(opts.limit ?? 2000, 1), 20000)
      const maxDepth = Math.min(Math.max(opts.maxDepth ?? (opts.recursive ? 3 : 0), 0), 8)
      const entries: DirEntry[] = []

      const walk = async (dir: string, depth: number): Promise<void> => {
        if (entries.length >= limit) return
        let dirents
        try {
          dirents = await readdir(dir, { withFileTypes: true })
        } catch {
          return
        }
        for (const d of dirents) {
          if (entries.length >= limit) return
          const full = join(dir, d.name)
          const isDirectory = d.isDirectory()
          let size = 0
          let modifiedAt = 0
          try {
            const st = await stat(full)
            size = st.isFile() ? st.size : 0
            modifiedAt = st.mtimeMs
          } catch {
            // 忽略无权限/失效的条目
          }
          entries.push({ name: d.name, path: full, isDirectory, size, modifiedAt })
          if (isDirectory && depth < maxDepth) await walk(full, depth + 1)
        }
      }

      await walk(root, 0)

      const exts = opts.extensions
        ?.map((e) => e.trim().toLowerCase().replace(/^\./, ''))
        .filter((e) => e.length > 0)
      if (exts && exts.length > 0) {
        return entries.filter(
          (e) => e.isDirectory || exts.includes(extname(e.name).toLowerCase().replace(/^\./, ''))
        )
      }
      return entries
    },

    /** 确保目录存在（递归创建）；路径必须落在用户已授权的范围内 */
    async ensureDirectory(dir: string): Promise<boolean> {
      const p = typeof dir === 'string' ? dir.trim() : ''
      if (!p) throw new AppError('INVALID_ARG', '缺少目录路径')
      if (!grants.isGranted(p)) {
        throw new AppError('PERMISSION_DENIED', '该目录不在用户授权范围内，请先通过「选择文件夹」授权')
      }
      await mkdir(p, { recursive: true })
      return true
    },

    async renameFile(opts: RenameFileOptions): Promise<string> {
      const src = typeof opts?.path === 'string' ? opts.path : ''
      const newName = typeof opts?.newName === 'string' ? opts.newName : ''
      if (!src || !newName) throw new AppError('INVALID_ARG', '重命名参数不完整')
      if (/[\\/]/.test(newName) || newName === '.' || newName === '..') {
        throw new AppError('INVALID_ARG', '新文件名不能包含路径分隔符')
      }
      if (!grants.isGranted(src)) {
        throw new AppError('PERMISSION_DENIED', '该文件不在用户授权范围内，请先通过对话框授权')
      }
      const dest = join(dirname(src), newName)
      if (!grants.isGranted(dest)) {
        throw new AppError('PERMISSION_DENIED', '目标文件不在用户授权范围内')
      }
      if (dest === src) return dest
      try {
        await stat(dest)
        if (!opts.overwrite) {
          throw new AppError('VALIDATION_FAILED', `目标文件已存在：${newName}`)
        }
        await rm(dest, { force: true })
      } catch (err) {
        if (err instanceof AppError) throw err
        // 目标不存在时继续重命名
      }
      await renamePath(src, dest)
      return dest
    },

    async writeFileTo(opts: WriteFileOptions): Promise<boolean> {
      const target = typeof opts?.path === 'string' ? opts.path : ''
      if (!target) throw new AppError('INVALID_ARG', '缺少写入路径')
      if (!(opts.data instanceof Uint8Array)) throw new AppError('INVALID_ARG', '文件内容必须是字节数组')
      if (!grants.isGranted(target)) {
        throw new AppError('PERMISSION_DENIED', '该文件不在用户授权范围内，请先通过对话框授权')
      }
      await writeFile(target, Buffer.from(opts.data))
      return true
    },

    async revealInFolder(target: string): Promise<boolean> {
      const p = typeof target === 'string' ? target : ''
      if (!p) throw new AppError('INVALID_ARG', '缺少路径')
      shell.showItemInFolder(p)
      return true
    },

    readClipboard: (): Promise<string> => clipboard.readText(),

    writeClipboard: (text: string): Promise<void> => clipboard.writeText(text),

    /** 写入剪贴板图片（PNG dataURL，截图插件用；Electron 45 起走 ClipboardItem 异步接口） */
    async writeClipboardImage(dataUrl: string): Promise<void> {
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        throw new AppError('INVALID_ARG', '剪贴板图片必须是 data:image/ 开头的 dataURL')
      }
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
      if (!base64) throw new AppError('INVALID_ARG', '图片数据无法解析')
      const buffer = Buffer.from(base64, 'base64')
      const blob = new Blob([buffer], { type: dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/png' })
      // 全局的 DOM ClipboardItem 与 Electron.ClipboardItem 类型不兼容，显式用 Electron 版本
      await clipboard.write([new Electron.ClipboardItem({ [blob.type]: blob })])
    },

    notify: (input: NotifyInput): void => {
      deps.notify(input)
    },

    async openExternal(url: string): Promise<void> {
      try {
        await shell.openExternal(url)
      } catch (err) {
        deps.logger.warn('open-external-failed', err)
        throw new AppError('INTERNAL_ERROR', '无法打开链接')
      }
    },

    async openPath(target: string): Promise<boolean> {
      // shell.openPath 返回空串表示成功，非空为系统错误描述
      const failure = await shell.openPath(target)
      if (failure) {
        deps.logger.warn('open-path-failed', new Error(`${target}: ${failure}`))
        throw new AppError('INTERNAL_ERROR', `无法打开路径：${failure}`)
      }
      return true
    },

    listBrowsers: async (): Promise<BrowserOption[]> => {
      const list: BrowserOption[] = [{ id: 'default', name: '系统默认浏览器', isDefault: true }]
      const progId = await detectDefaultProgId()
      for (const c of browserCandidates()) {
        if (!c.paths.some((p) => p && existsSync(p))) continue
        const isDefault =
          progId !== '' && c.progIdHints.some((hint) => progId.toLowerCase().includes(hint.toLowerCase()))
        list.push({ id: c.id, name: c.name, isDefault })
      }
      return list
    },

    async openExternalWith(url: string, browserId: string): Promise<void> {
      // 'default' 直接交给系统默认浏览器
      if (browserId === 'default') {
        await shell.openExternal(url)
        return
      }
      // 只接受宿主探测得到的标识，插件无法指定任意可执行文件
      const target = browserCandidates().find((c) => c.id === browserId)
      const exe = target?.paths.find((p) => p && existsSync(p))
      if (!target || !exe) throw new AppError('NOT_FOUND', '未找到该浏览器，请重新选择')
      try {
        // macOS 用 open -a 启动应用；Windows 直接拉起浏览器 exe 并传网址
        const child =
          process.platform === 'darwin'
            ? spawn('open', ['-a', target.appName ?? target.name, url], { detached: true, stdio: 'ignore' })
            : spawn(exe, [url], { detached: true, stdio: 'ignore' })
        child.unref()
      } catch (err) {
        deps.logger.warn('open-browser-failed', err)
        throw new AppError('INTERNAL_ERROR', '无法启动浏览器')
      }
    },

    systemInfo: (): SystemInfo => ({
      platform: process.platform === 'darwin' ? 'darwin' : 'win32',
      appVersion: app.getVersion(),
      locale: app.getLocale(),
      isPackaged: app.isPackaged
    }),

    /**
     * 截取鼠标所在显示器的画面（取色用）。
     *
     * - `hideWindows: true` 时先隐藏本应用全部窗口、等系统重绘再抓屏，
     *   这样截图里没有自己的界面，取色范围可覆盖窗口之外的桌面与其他应用。
     * - 抓屏按显示器的物理像素取 1:1 画面，缩放显示器也不会损失精度。
     */
    async snapshotScreen(
      options?: ScreenSnapshotOptions,
      callerWindowId?: number
    ): Promise<ScreenSnapshot> {
      const shouldHide = options?.hideWindows === true
      if (shouldHide) {
        try {
          deps.hideWindows?.()
        } catch (err) {
          deps.logger.warn('screen-hide-windows-failed', err)
        }
        await delay(options?.hideDelayMs ?? DEFAULT_CAPTURE_DELAY_MS)
      }
      try {
        return await captureAllDisplays(deps.logger)
      } finally {
        if (shouldHide) {
          try {
            deps.showWindows?.(callerWindowId)
          } catch (err) {
            deps.logger.warn('screen-show-windows-failed', err)
          }
        }
      }
    },

    async listMcpServers(): Promise<McpServerState[]> {
      if (!deps.mcp) return []
      return deps.mcp.listServers()
    },

    /** 微信式交互截图：全屏覆盖层框选，返回所选区域 dataURL；取消为 null */
    async captureInteractive(callerWindowId?: number): Promise<string | null> {
      return deps.screenshotOverlay.start('screenshot', callerWindowId)
    },

    /** 微信式放大镜取色：全屏覆盖层单击取色，返回 HEX；取消为 null */
    async pickColor(callerWindowId?: number): Promise<string | null> {
      return deps.screenshotOverlay.start('pick', callerWindowId)
    },

    async callMcpTool(request: McpCallRequest): Promise<McpToolResult> {
      if (!deps.mcp) throw new AppError('INTERNAL_ERROR', '宿主未启用 MCP 服务')
      return deps.mcp.callTool(request)
    },

    /** 查找白名单外部程序的安装路径；未安装返回 null */
    async whichExecutable(command: string): Promise<string | null> {
      const name = typeof command === 'string' ? command.trim().toLowerCase() : ''
      if (!isAllowedExternalTool(name)) {
        throw new AppError('PERMISSION_DENIED', `宿主未开放该外部程序：${command}`)
      }
      return resolveExternalTool(name)
    },

    /** 执行白名单外部程序（7z.exe，优先用应用内置版），路径由宿主解析 */
    async execProcess(options: ProcessExecOptions): Promise<ProcessExecResult> {
      const name = typeof options?.command === 'string' ? options.command.trim().toLowerCase() : ''
      if (!isAllowedExternalTool(name)) {
        throw new AppError('PERMISSION_DENIED', `宿主未开放该外部程序：${options?.command ?? ''}`)
      }
      const exePath = await resolveExternalTool(name)
      if (!exePath) {
        throw new AppError('NOT_FOUND', `未找到 ${name}，请先安装后再试`)
      }
      const token = typeof options.progressToken === 'string' ? options.progressToken.trim() : ''
      if (token) {
        return runProcessWithProgress(
          token,
          exePath,
          options.args ?? [],
          options.cwd,
          options.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS
        )
      }
      return runProcess(exePath, options.args ?? [], options.cwd, options.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS)
    },

    /** 查询带进度任务的状态 */
    async execProgress(token: string): Promise<ProcessExecProgress> {
      const key = typeof token === 'string' ? token.trim() : ''
      const session = execSessions.get(key)
      if (!session) return { running: false, percent: -1, text: '' }
      if (!session.done) {
        return { running: true, percent: session.percent, text: session.text }
      }
      return {
        running: false,
        percent: session.percent,
        text: session.text,
        code: session.code,
        stdout: session.stdout,
        stderr: session.stderr,
        cancelled: session.cancelled
      }
    },

    /** 取消带进度任务 */
    async cancelProcess(token: string): Promise<boolean> {
      const key = typeof token === 'string' ? token.trim() : ''
      const session = execSessions.get(key)
      if (!session || session.done) return false
      session.cancelledFlag = true
      session.cancelled = true
      try {
        session.child.kill()
        return true
      } catch {
        return false
      }
    },

    /** 本机 HTTP 请求（仅回环地址） */
    async localHttpRequest(options: LocalHttpRequestOptions): Promise<LocalHttpResponse> {
      const raw = typeof options?.url === 'string' ? options.url : ''
      if (!raw) throw new AppError('INVALID_ARG', '缺少请求地址')
      let url: URL
      try {
        url = new URL(raw)
      } catch {
        throw new AppError('INVALID_ARG', '请求地址不合法')
      }
      if (url.protocol !== 'http:') {
        throw new AppError('PERMISSION_DENIED', '仅支持 http:// 协议的本机地址')
      }
      if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
        throw new AppError('PERMISSION_DENIED', '仅允许访问本机地址（localhost / 127.0.0.1）')
      }
      return requestLoopback(url, options.method ?? 'GET', options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS)
    },

    /* ------------------------- 局域网传输（lan 能力） ------------------------- */

    lanGetLocalInfo: (): Promise<LanLocalInfo> => {
      if (!deps.lan) throw new AppError('PLATFORM_UNSUPPORTED', '局域网传输服务不可用')
      return Promise.resolve(deps.lan.getLocalInfo())
    },

    lanShareState: (): Promise<LanShareState> => {
      if (!deps.lan) throw new AppError('PLATFORM_UNSUPPORTED', '局域网传输服务不可用')
      return Promise.resolve(deps.lan.shareState())
    },

    async lanStartShare(options: LanShareOptions): Promise<LanShareState> {
      if (!deps.lan) throw new AppError('PLATFORM_UNSUPPORTED', '局域网传输服务不可用')
      for (const p of options.paths) {
        if (!grants.isGranted(p)) {
          throw new AppError('PERMISSION_DENIED', '共享路径不在用户授权范围内，请先通过对话框选择')
        }
      }
      return deps.lan.startShare(options)
    },

    lanStopShare: (): Promise<void> => {
      if (!deps.lan) throw new AppError('PLATFORM_UNSUPPORTED', '局域网传输服务不可用')
      return deps.lan.stopShare()
    },

    lanDiscoverPeers: (timeoutMs?: number): Promise<LanPeer[]> => {
      if (!deps.lan) throw new AppError('PLATFORM_UNSUPPORTED', '局域网传输服务不可用')
      return deps.lan.discoverPeers(timeoutMs)
    },

    async lanSendToPeer(options: LanSendOptions): Promise<LanSendResult> {
      if (!deps.lan) throw new AppError('PLATFORM_UNSUPPORTED', '局域网传输服务不可用')
      for (const p of options.paths) {
        if (!grants.isGranted(p)) {
          throw new AppError('PERMISSION_DENIED', '发送路径不在用户授权范围内，请先通过对话框选择')
        }
      }
      return deps.lan.sendToPeer(options)
    },

    /* --------------------------- IIS 管理（iis 能力） --------------------------- */

    iisExecScript: (script: string, timeoutMs?: number, elevate?: boolean): Promise<IisExecResult> => {
      return runIisScript(script, timeoutMs, elevate)
    }
  }
}

/**
 * 带进度的外部程序会话。
 *
 * 进度来源：外部程序把进度写进 stdout（7-Zip 用 `-bsp1` 输出 `94% + big.bin`，
 * 以 \r 覆盖刷新），宿主解析成百分比供插件轮询。
 */
interface ExecSession {
  child: ChildProcess
  percent: number
  text: string
  stdout: string
  stderr: string
  done: boolean
  code: number
  cancelled: boolean
  cancelledFlag: boolean
  /** 结束时间戳（用于回收过期会话） */
  finishedAt: number
}

/** 进行中的会话（token → 会话）；已结束的会话保留一小段时间供插件读取最终结果 */
const execSessions = new Map<string, ExecSession>()
/** 已结束会话的保留时长（毫秒） */
const EXEC_SESSION_TTL = 60_000

function reapExecSessions(): void {
  const now = Date.now()
  for (const [token, session] of execSessions) {
    if (session.done && now - session.finishedAt > EXEC_SESSION_TTL) execSessions.delete(token)
  }
}

/** 从外部程序的输出里解析进度百分比（形如 ` 94% + big.bin`） */
export function parseProgressPercent(text: string): number {
  const matches = text.match(/(\d{1,3})\s*%/g)
  if (!matches || matches.length === 0) return -1
  let last = -1
  for (const m of matches) {
    const n = Number.parseInt(m.replace('%', '').trim(), 10)
    if (Number.isFinite(n) && n >= 0 && n <= 100) last = n
  }
  return last
}

/** 运行外部程序并收集输出（不经 shell，避免参数注入） */
function runProcess(
  exe: string,
  args: string[],
  cwd: string | undefined,
  timeoutMs: number
): Promise<ProcessExecResult> {
  return new Promise((resolve) => {
    execFile(
      exe,
      args,
      {
        ...(cwd ? { cwd } : {}),
        timeout: Math.max(1000, timeoutMs),
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8'
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ code: 0, stdout: String(stdout), stderr: String(stderr), timedOut: false })
          return
        }
        const killed = Boolean((error as { killed?: boolean }).killed)
        const rawCode = (error as { code?: unknown }).code
        const code = typeof rawCode === 'number' ? rawCode : killed ? -1 : 1
        resolve({
          code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? '') || String(error.message ?? ''),
          timedOut: killed
        })
      }
    )
  })
}

/**
 * 运行外部程序并登记进度会话（供 progress / cancel 查询与中断）。
 * stdout 会被持续读取，用于解析百分比。
 */
function runProcessWithProgress(
  token: string,
  exe: string,
  args: string[],
  cwd: string | undefined,
  timeoutMs: number
): Promise<ProcessExecResult> {
  return new Promise((resolve) => {
    const child = spawn(exe, args, {
      ...(cwd ? { cwd } : {}),
      windowsHide: true,
      env: process.env
    })
    const session: ExecSession = {
      child,
      percent: -1,
      text: '',
      stdout: '',
      stderr: '',
      done: false,
      code: 0,
      cancelled: false,
      cancelledFlag: false,
      finishedAt: Date.now()
    }
    execSessions.set(token, session)
    reapExecSessions()

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      session.stdout += chunk
      // 进度行以 \r 覆盖，只保留最后一段
      const tail = chunk.split('\r').pop() ?? chunk
      const percent = parseProgressPercent(tail)
      if (percent >= 0) {
        session.percent = percent
        session.text = tail.trim()
      }
    })
    child.stderr?.on('data', (chunk: string) => {
      session.stderr += chunk
    })

    const timer = setTimeout(() => {
      session.cancelledFlag = true
      child.kill()
    }, Math.max(1000, timeoutMs))

    child.on('error', (err: Error) => {
      clearTimeout(timer)
      session.done = true
      session.code = -1
      session.stderr += String(err.message ?? err)
      session.finishedAt = Date.now()
      resolve({ code: -1, stdout: session.stdout, stderr: session.stderr, timedOut: false })
    })

    child.on('close', (code: number | null) => {
      clearTimeout(timer)
      session.done = true
      session.code = typeof code === 'number' ? code : -1
      session.cancelled = session.cancelledFlag
      session.finishedAt = Date.now()
      resolve({
        code: session.code,
        stdout: session.stdout,
        stderr: session.stderr,
        timedOut: session.cancelledFlag
      })
    })
  })
}

/** 回环地址 HTTP 请求 */
function requestLoopback(url: URL, method: string, timeoutMs: number): Promise<LocalHttpResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        protocol: 'http:',
        hostname: url.hostname,
        port: url.port || 80,
        path: `${url.pathname}${url.search}`,
        method,
        timeout: Math.max(500, timeoutMs)
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const headers: Record<string, string> = {}
          for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value === 'string') headers[key.toLowerCase()] = value
            else if (Array.isArray(value)) headers[key.toLowerCase()] = value.join(', ')
          }
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers
          })
        })
      }
    )
    req.on('timeout', () => {
      req.destroy(new Error('请求超时'))
    })
    req.on('error', (err: Error) => {
      reject(new AppError('INTERNAL_ERROR', `本机请求失败：${err.message}`))
    })
    req.end()
  })
}

/* ------------------------------ 浏览器探测（网址收藏等插件用） ------------------------------ */

const execFileAsync = promisify(execFile)

interface BrowserCandidate {
  id: string
  name: string
  /** macOS 用 `open -a <appName>` 启动 */
  appName?: string
  /** 注册表 ProgId 关键字（用于标记系统默认浏览器） */
  progIdHints: string[]
  /** 候选可执行文件路径（只探测这些固定位置，不接收插件传入路径） */
  paths: string[]
}

/** 本机可能的浏览器清单（存在性过滤后才是「已安装」） */
function browserCandidates(): BrowserCandidate[] {
  if (process.platform === 'darwin') {
    return [
      { id: 'safari', name: 'Safari', appName: 'Safari', progIdHints: [], paths: ['/Applications/Safari.app/Contents/MacOS/Safari'] },
      { id: 'chrome', name: 'Google Chrome', appName: 'Google Chrome', progIdHints: ['chrome'], paths: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] },
      { id: 'edge', name: 'Microsoft Edge', appName: 'Microsoft Edge', progIdHints: ['edge'], paths: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'] },
      { id: 'firefox', name: 'Mozilla Firefox', appName: 'Firefox', progIdHints: ['firefox'], paths: ['/Applications/Firefox.app/Contents/MacOS/firefox'] }
    ]
  }
  const pf = process.env['ProgramFiles'] ?? 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const local = process.env['LOCALAPPDATA'] ?? ''
  const at = (base: string, sub: string): string => (base ? join(base, sub) : '')
  return [
    {
      id: 'edge',
      name: 'Microsoft Edge',
      progIdHints: ['MSEdge'],
      paths: [at(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'), at(pf, 'Microsoft\\Edge\\Application\\msedge.exe')]
    },
    {
      id: 'chrome',
      name: 'Google Chrome',
      progIdHints: ['Chrome'],
      paths: [
        at(pf, 'Google\\Chrome\\Application\\chrome.exe'),
        at(pf86, 'Google\\Chrome\\Application\\chrome.exe'),
        at(local, 'Google\\Chrome\\Application\\chrome.exe')
      ]
    },
    {
      id: 'firefox',
      name: 'Mozilla Firefox',
      progIdHints: ['Firefox'],
      paths: [at(pf, 'Mozilla Firefox\\firefox.exe'), at(pf86, 'Mozilla Firefox\\firefox.exe')]
    },
    {
      id: 'brave',
      name: 'Brave',
      progIdHints: ['Brave'],
      paths: [at(pf, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'), at(pf86, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe')]
    },
    {
      id: '360',
      name: '360 极速浏览器',
      progIdHints: ['360'],
      paths: [at(pf86, '360\\360Chrome\\Chrome\\Application\\360chrome.exe'), at(pf, '360\\360Chrome\\Chrome\\Application\\360chrome.exe')]
    }
  ]
}

/** 读注册表判断系统默认浏览器 ProgId（失败视为未知） */
async function detectDefaultProgId(): Promise<string> {
  if (process.platform !== 'win32') return ''
  try {
    const { stdout } = await execFileAsync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice', '/v', 'ProgId'],
      { windowsHide: true }
    )
    return /ProgId\s+REG_SZ\s+(\S+)/.exec(stdout)?.[1] ?? ''
  } catch {
    return ''
  }
}
