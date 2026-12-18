/**
 * Everything 检索结果解析（纯逻辑）。
 *
 * 支持两种后端：
 * - ES 命令行工具（es.exe）：每行一个完整路径；
 * - Everything HTTP Server：返回 JSON。
 */

export interface SearchHit {
  /** 完整路径 */
  path: string
  /** 文件名 */
  name: string
  /** 所在目录 */
  folder: string
  /** 字节数（后端未提供时为 0） */
  size: number
  /** 修改时间（后端未提供时为空） */
  modified: string
  /** 类型：file / folder */
  type: 'file' | 'folder'
}

/** 解析 es.exe 的输出（每行一个完整路径） */
export function parseEsOutput(stdout: string): SearchHit[] {
  const hits: SearchHit[] = []
  for (const raw of stdout.split(/\r?\n/)) {
    const path = raw.trim()
    if (!path) continue
    hits.push(toHit(path, 0, ''))
  }
  return hits
}

interface EverythingJsonResult {
  type?: string
  name?: string
  path?: string
  size?: number
  date_modified?: string
}

/** 解析 Everything HTTP Server 的 JSON 响应 */
export function parseEverythingJson(body: string): SearchHit[] {
  let payload: { results?: EverythingJsonResult[] }
  try {
    payload = JSON.parse(body) as { results?: EverythingJsonResult[] }
  } catch {
    return []
  }
  const results = payload.results
  if (!Array.isArray(results)) return []
  const hits: SearchHit[] = []
  for (const item of results) {
    const path = typeof item.path === 'string' ? item.path : ''
    if (!path) continue
    const size = typeof item.size === 'number' ? item.size : 0
    const modified = typeof item.date_modified === 'string' ? item.date_modified : ''
    const type = item.type === 'folder' ? 'folder' : 'file'
    hits.push(toHit(path, size, modified, type))
  }
  return hits
}

/** 拆分路径为「文件名 / 所在目录」 */
function toHit(
  path: string,
  size: number,
  modified: string,
  type: 'file' | 'folder' = 'file'
): SearchHit {
  const normalized = path.replace(/[\\/]+$/, '')
  const idx = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'))
  const name = idx >= 0 ? normalized.slice(idx + 1) : normalized
  const folder = idx >= 0 ? normalized.slice(0, idx) : ''
  return { path: normalized, name, folder, size, modified, type }
}

/** 构造 Everything HTTP Server 的查询地址 */
export function buildEverythingUrl(
  port: number,
  query: string,
  options: { limit?: number; folderOnly?: boolean } = {}
): string {
  const params = new URLSearchParams()
  params.set('search', query)
  params.set('json', '1')
  params.set('path_column', '1')
  params.set('size_column', '1')
  params.set('date_modified_column', '1')
  params.set('count', String(options.limit ?? 200))
  if (options.folderOnly) params.set('folders', '1')
  return `http://localhost:${port}/?${params.toString()}`
}

/** 构造 HTTP 服务器的健康检查地址（空查询 + 只取 1 条，用于探测服务是否开启） */
export function buildEverythingHealthUrl(port: number): string {
  const params = new URLSearchParams()
  params.set('search', '')
  params.set('json', '1')
  params.set('count', '1')
  return `http://localhost:${port}/?${params.toString()}`
}

/**
 * 判断 ES 命令行的失败原因。
 * ES 必须连接正在运行的 Everything；主程序没开时才会走到这里。
 */
export function diagnoseEsFailure(stderr: string, exitCode: number): 'not-running' | 'other' {
  const text = stderr.toLowerCase()
  if (
    text.includes('ipc') ||
    text.includes('everything') && text.includes('not running') ||
    text.includes('window not found') ||
    text.includes('找不到') ||
    text.includes('未运行')
  ) {
    return 'not-running'
  }
  return exitCode === 1 ? 'other' : 'other'
}

/** ES 的常见报错文案 */
export const ES_ERROR_HINTS = {
  notRunning: '未找到正在运行的 Everything，请先启动 Everything 主程序后再试',
  noResult: 'ES 查询没有匹配结果',
  other: 'ES 查询失败'
} as const

/** 构造 es.exe 的参数（宿主白名单只放行 es.exe） */
export function buildEsArgs(query: string, limit = 200): string[] {
  return ['-full-path-and-name', '-max-results', String(limit), query]
}

/** 人类可读的体积 */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}
