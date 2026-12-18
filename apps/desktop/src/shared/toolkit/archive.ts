/**
 * 7-Zip 命令行封装（纯逻辑：拼参数、解析输出）。
 *
 * 真正的执行由宿主能力 `process.exec` 完成（宿主白名单只放行 7z.exe），
 * 本文件只负责「拼命令」与「读输出」，便于单测。
 */

export type ArchiveFormat = 'zip' | '7z' | 'tar' | 'gzip' | 'bz2' | 'xz'

export interface ArchiveFormatInfo {
  value: ArchiveFormat
  label: string
  /** 7z 的 `-t` 参数值 */
  type: string
  /** 默认扩展名（不含点） */
  ext: string
}

export const ARCHIVE_FORMATS: ArchiveFormatInfo[] = [
  { value: 'zip', label: 'ZIP（通用）', type: 'zip', ext: 'zip' },
  { value: '7z', label: '7z（压缩率最高）', type: '7z', ext: '7z' },
  { value: 'tar', label: 'TAR（不压缩）', type: 'tar', ext: 'tar' },
  { value: 'gzip', label: 'GZIP（单文件 .gz）', type: 'gzip', ext: 'gz' },
  { value: 'bz2', label: 'BZIP2（单文件 .bz2）', type: 'bzip2', ext: 'bz2' },
  { value: 'xz', label: 'XZ（单文件 .xz）', type: 'xz', ext: 'xz' }
]

export interface CompressOptions {
  format: ArchiveFormat
  /** 压缩级别 0~9（0=仅存储，9=极限压缩） */
  level: number
  /** 是否包含隐藏文件（7z 的 -x! 开关较复杂，这里用通配） */
  includeHidden: boolean
  /** 子目录递归深度，0 表示不递归 */
  depth: number
}

export interface CompressCommand {
  command: string
  args: string[]
  /** 给用户看的一句话说明 */
  summary: string
}

/** 压缩命令：7z a -t<type> -mx<level> -o<输出目录> <压缩包> <文件...> */
export function buildCompressCommand(
  archivePath: string,
  sources: string[],
  options: CompressOptions
): CompressCommand {
  const info = ARCHIVE_FORMATS.find((f) => f.value === options.format) ?? ARCHIVE_FORMATS[0]!
  // -bsp1：把进度百分比写到 stdout（形如 `94% + big.bin`），供插件展示进度条
  const args: string[] = ['a', `-t${info.type}`, `-mx${Math.min(9, Math.max(0, options.level))}`, '-y', '-bsp1']
  if (!options.includeHidden) args.push('-xr!')
  args.push(archivePath)
  args.push(...sources)
  return {
    command: '7z.exe',
    args,
    summary: `压缩 ${sources.length} 个项目为 ${info.label}`
  }
}

/** 解压命令：7z x -o<输出目录> <压缩包> */
export function buildExtractCommand(archivePath: string, outputDir: string): CompressCommand {
  return {
    command: '7z.exe',
    args: ['x', `-o${outputDir}`, '-y', '-bsp1', archivePath],
    summary: '解压到指定目录'
  }
}

/** 列出压缩包内容：7z l <压缩包> */
export function buildListCommand(archivePath: string): CompressCommand {
  return {
    command: '7z.exe',
    args: ['l', '-slt', archivePath],
    summary: '读取压缩包内容列表'
  }
}

export interface ArchiveEntry {
  path: string
  size: number
  modified: string
  folder: boolean
}

/**
 * 解析 `7z l -slt` 的输出。
 * -slt 会输出 `Path = ...` / `Size = ...` / `Modified = ...` / `Folder = ...` 这样的键值对。
 * 传入 `archivePath` 时会剔除压缩包自身这一条。
 */
export function parseArchiveListing(stdout: string, archivePath?: string): ArchiveEntry[] {
  const entries: ArchiveEntry[] = []
  let current: ArchiveEntry | null = null
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const eq = line.indexOf(' = ')
    if (eq < 0) continue
    const key = line.slice(0, eq)
    const value = line.slice(eq + 3)
    if (key === 'Path') {
      if (current) entries.push(current)
      current = { path: value, size: 0, modified: '', folder: false }
      continue
    }
    if (!current) continue
    if (key === 'Size') {
      const n = Number(value)
      current.size = Number.isFinite(n) ? n : 0
    } else if (key === 'Modified') {
      current.modified = value
    } else if (key === 'Folder') {
      current.folder = value === '+'
    }
  }
  if (current) entries.push(current)
  if (archivePath) {
    const target = archivePath.toLowerCase()
    return entries.filter((e) => e.path.toLowerCase() !== target)
  }
  return entries
}

/** 人类可读的体积 */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}
