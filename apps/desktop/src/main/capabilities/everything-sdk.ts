import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { AppError } from '@qizuo/plugin-sdk'
import type { EverythingFileHit } from '@qizuo/plugin-sdk'

/**
 * Everything 官方 SDK（Everything64.dll）封装。
 *
 * 为什么用 SDK 而不是命令行 / HTTP：
 * - `es.exe` 不在 Everything 安装包里，要用户单独下载；
 * - HTTP 服务器在 Everything 中默认关闭，用户要先开服务再填端口；
 * - SDK 直接读 Everything 的内存索引，拿到的还是结构化字段（大小 / 修改时间 / 类型）。
 *
 * 官方 SDK 是一组**扁平 C 导出函数**（内部维护一份全局查询状态），
 * 因此 FFI 绑定非常直接，不需要构造任何结构体。
 *
 * 前置条件：本机必须已安装并正在运行 Everything 主程序，
 * 否则 `Everything_Query` 返回 false 且错误码为 EVERYTHING_ERROR_IPC(2)。
 */

/** 官方 SDK 错误码 */
const EVERYTHING_OK = 0
const EVERYTHING_ERROR_IPC = 2

/** 请求标志（与 everything_ipc.h 的 EVERYTHING_REQUEST_* 对齐） */
const REQUEST_FILE_NAME = 0x00000001
const REQUEST_PATH = 0x00000002
const REQUEST_SIZE = 0x00000004
const REQUEST_DATE_MODIFIED = 0x00000010
const REQUEST_TYPE = 0x00000040

/** DLL 候选文件名：Electron 45 是 x64，用 64 位版本 */
const DLL_NAMES = ['Everything64.dll', 'Everything.dll']

export interface EverythingSdkHit {
  path: string
  name: string
  folder: string
  size: number
  modified: string
  type: 'file' | 'folder'
}

export interface EverythingSdkQuery {
  hits: EverythingSdkHit[]
  total: number
}

/** koffi 是原生依赖；未安装或加载失败时降级，不影响应用启动 */
type KoffiModule = {
  load(path: string): unknown
  func(signature: string): (...args: unknown[]) => unknown
}

interface EverythingApi {
  GetMajorVersion(): number
  GetMinorVersion(): number
  GetLastError(): number
  SetSearchW(search: string): void
  SetMax(max: number): void
  SetRequestFlags(flags: number): void
  QueryW(wait: boolean): boolean
  GetNumResults(): number
  GetTotResults(): number
  IsFolderResult(index: number): boolean
  GetResultFullPathNameW(index: number, buf: Buffer, size: number): number
  GetResultSize(index: number, out: Buffer): boolean
  GetResultDateModified(index: number, out: Buffer): boolean
  Reset(): void
}

let cachedApi: EverythingApi | null = null
let cachedDllPath: string | null = null

/** Everything 安装目录候选（用于查找用户自行下载的 SDK） */
function candidateDirs(): string[] {
  const dirs: string[] = []
  if (process.platform !== 'win32') return dirs
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const localAppData = process.env.LOCALAPPDATA ?? ''
  const userProfile = process.env.USERPROFILE ?? ''
  const systemDrive = process.env.SystemDrive ?? 'C:'
  for (const root of [programFiles, programFilesX86, localAppData, userProfile, join(systemDrive, 'Tools')]) {
    if (!root) continue
    dirs.push(join(root, 'Everything'), join(root, 'Everything 1.5a'), join(root, 'Everything SDK'))
  }
  if (localAppData) dirs.push(join(localAppData, 'Everything'))
  if (userProfile) dirs.push(join(userProfile, 'Downloads', 'Everything SDK'))
  return dirs
}

/**
 * 定位 Everything SDK 的 DLL。
 * 优先用**随包分发**的副本（用户无需额外下载），其次找用户自己放的。
 */
export function resolveEverythingDll(): string | null {
  const dirs: string[] = []
  // 随包分发：打包后在 resources/sdk，开发态在 apps/desktop/resources/sdk
  dirs.push(join(process.resourcesPath ?? '', 'sdk'))
  dirs.push(join(__dirname, '../../resources/sdk'))
  dirs.push(...candidateDirs())
  for (const dir of dirs) {
    for (const name of DLL_NAMES) {
      const full = join(dir, name)
      try {
        if (existsSync(full)) return full
      } catch {
        // 忽略非法路径
      }
    }
  }
  return null
}

function loadApi(): EverythingApi | null {
  if (cachedApi) return cachedApi
  const dllPath = resolveEverythingDll()
  if (!dllPath) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- koffi 按需加载（未装 DLL 时不应在启动期引入原生模块）
    const koffi = require('koffi') as KoffiModule
    const lib = koffi.load(dllPath) as { func: (sig: string) => (...args: unknown[]) => unknown }
    cachedApi = {
      GetMajorVersion: lib.func('uint32_t __stdcall Everything_GetMajorVersion()') as () => number,
      GetMinorVersion: lib.func('uint32_t __stdcall Everything_GetMinorVersion()') as () => number,
      GetLastError: lib.func('uint32_t __stdcall Everything_GetLastError()') as () => number,
      SetSearchW: lib.func('void __stdcall Everything_SetSearchW(const char16_t *lpString)') as (
        s: string
      ) => void,
      SetMax: lib.func('void __stdcall Everything_SetMax(uint32_t dwMax)') as (n: number) => void,
      SetRequestFlags: lib.func('void __stdcall Everything_SetRequestFlags(uint32_t dwRequestFlags)') as (
        n: number
      ) => void,
      QueryW: lib.func('bool __stdcall Everything_QueryW(bool bWait)') as (w: boolean) => boolean,
      GetNumResults: lib.func('uint32_t __stdcall Everything_GetNumResults()') as () => number,
      GetTotResults: lib.func('uint32_t __stdcall Everything_GetTotResults()') as () => number,
      IsFolderResult: lib.func('bool __stdcall Everything_IsFolderResult(uint32_t dwIndex)') as (
        i: number
      ) => boolean,
      GetResultFullPathNameW: lib.func(
        'uint32_t __stdcall Everything_GetResultFullPathNameW(uint32_t dwIndex, char16_t *wbuf, uint32_t wbuf_size)'
      ) as (i: number, buf: Buffer, size: number) => number,
      GetResultSize: lib.func(
        'bool __stdcall Everything_GetResultSize(uint32_t dwIndex, int64_t *lpSize)'
      ) as (i: number, out: Buffer) => boolean,
      GetResultDateModified: lib.func(
        'bool __stdcall Everything_GetResultDateModified(uint32_t dwIndex, uint32_t *lpDateModified)'
      ) as (i: number, out: Buffer) => boolean,
      Reset: lib.func('void __stdcall Everything_Reset()') as () => void
    }
    cachedDllPath = dllPath
    return cachedApi
  } catch {
    // DLL 存在但加载失败（位数不匹配 / 被占用）——当作不可用
    return null
  }
}

/** DLL 路径（用于展示给用户）；未找到返回 null */
export function everythingDllPath(): string | null {
  if (cachedDllPath) return cachedDllPath
  return resolveEverythingDll()
}

/** SDK 是否可用（DLL 存在且能加载） */
export function isEverythingSdkAvailable(): boolean {
  return loadApi() !== null
}

/** FILETIME → ISO 字符串 */
function fileTimeToIso(low: number, high: number): string {
  if (low === 0 && high === 0) return ''
  // FILETIME 是 100ns 自 1601-01-01 起的计数
  const epochMs = (high * 4294967296 + low) / 10000 - 11644473600000
  if (!Number.isFinite(epochMs) || epochMs <= 0) return ''
  const d = new Date(epochMs)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}:${pad(d.getSeconds())}`
}

/** 拆分路径为「文件名 / 所在目录」 */
function splitPath(path: string): { name: string; folder: string } {
  const normalized = path.replace(/[\\/]+$/, '')
  const idx = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'))
  if (idx < 0) return { name: normalized, folder: '' }
  return { name: normalized.slice(idx + 1), folder: normalized.slice(0, idx) }
}

/**
 * 执行一次索引查询。
 * 失败时抛出 AppError，错误信息面向用户可读。
 */
export function queryEverything(search: string, limit = 200): EverythingSdkQuery {
  const api = loadApi()
  if (!api) {
    throw new AppError(
      'NOT_FOUND',
      '未找到 Everything SDK（Everything64.dll），请安装 Everything 主程序并把 SDK 放到应用目录下'
    )
  }
  const trimmed = search.trim()
  if (!trimmed) throw new AppError('INVALID_ARG', '搜索关键词不能为空')

  const buf = Buffer.alloc(2048 * 2)
  const sizeBuf = Buffer.alloc(8)
  const timeBuf = Buffer.alloc(8)

  api.Reset()
  api.SetRequestFlags(
    REQUEST_FILE_NAME | REQUEST_PATH | REQUEST_SIZE | REQUEST_DATE_MODIFIED | REQUEST_TYPE
  )
  api.SetSearchW(trimmed)
  api.SetMax(Math.max(1, Math.min(limit, 10000)))

  let ok = false
  try {
    ok = api.QueryW(true)
  } catch (err) {
    throw new AppError('INTERNAL_ERROR', `Everything 查询异常：${err instanceof Error ? err.message : String(err)}`)
  }
  if (!ok) {
    const code = api.GetLastError()
    api.Reset()
    if (code === EVERYTHING_ERROR_IPC) {
      throw new AppError('NOT_FOUND', 'Everything 主程序未运行，请先启动 Everything 再试')
    }
    throw new AppError('INTERNAL_ERROR', `Everything 查询失败（错误码 ${code}）`)
  }

  const num = api.GetNumResults()
  const total = api.GetTotResults()
  const hits: EverythingSdkHit[] = []
  for (let i = 0; i < num; i++) {
    const len = api.GetResultFullPathNameW(i, buf, 2048)
    if (len === 0) continue
    const path = buf.toString('utf16le').slice(0, len)
    if (!path) continue
    const { name, folder } = splitPath(path)
    let size = 0
    if (api.GetResultSize(i, sizeBuf)) {
      const raw = sizeBuf.readBigInt64LE(0)
      size = raw > 0n && raw < BigInt(Number.MAX_SAFE_INTEGER) ? Number(raw) : 0
    }
    let modified = ''
    if (api.GetResultDateModified(i, timeBuf)) {
      modified = fileTimeToIso(timeBuf.readUInt32LE(0), timeBuf.readUInt32LE(4))
    }
    hits.push({
      path,
      name,
      folder,
      size,
      modified,
      type: api.IsFolderResult(i) ? 'folder' : 'file'
    })
  }
  api.Reset()
  return { hits, total }
}

/** 供能力层做形状转换 */
export function toFileHits(result: EverythingSdkQuery): EverythingFileHit[] {
  return result.hits
}

export { EVERYTHING_OK }
