/**
 * 数据备份的路径规划（纯逻辑：日期子文件夹、zip 文件名、防覆盖序号）。
 *
 * 只负责「算路径」，不碰文件系统：日期子文件夹的创建交给 file.ensureDirectory，
 * 压缩交给 process.exec（内置 7-Zip）。这样便于单测、也不依赖 Electron。
 */

/** 一次备份的落盘规划 */
export interface BackupPlan {
  /** 目标目录下按日期生成的子文件夹（如 `D:\backup\2026-12-22`），当天复用 */
  dateDir: string
  /** 压缩包文件名（如 `项目资料-20261222-143025.zip`），重名自动追加序号 */
  zipName: string
  /** 压缩包完整路径（dateDir/zipName） */
  zipPath: string
}

/** 兼容 Windows 与 POSIX 的路径分隔符 */
const SEP_RE = /[\\/]/

/** 取路径最后一段（纯字符串版 basename，兼容 `/` 与 `\`，忽略结尾分隔符） */
export function backupSourceName(sourcePath: string): string {
  // 盘符段（如 `D:`）不算名字；真实文件夹名不可能含 `:`，不会有误伤
  const parts = sourcePath
    .split(SEP_RE)
    .filter((p) => p.length > 0 && !p.endsWith(':'))
  return parts[parts.length - 1] ?? ''
}

/**
 * 拼接父目录下的子路径，沿用父路径的分隔符风格
 * （含 `\` 用反斜杠，否则用正斜杠），避免 Windows 上混合分隔符的观感问题。
 */
export function joinUnder(parent: string, child: string): string {
  const trimmedParent = parent.replace(/[\\/]+$/, '')
  if (!trimmedParent) return child
  const sep = trimmedParent.includes('\\') ? '\\' : '/'
  return `${trimmedParent}${sep}${child}`
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** 日期子文件夹名（本地时区）：`2026-12-22` */
export function backupDateFolderName(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 时间戳片段（本地时区）：`20261222-143025`，同一天多次备份靠它区分 */
export function backupTimestamp(date: Date): string {
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}

/**
 * 生成 zip 文件名：`<源文件夹名>-<时间戳>.zip`。
 *
 * 时间戳已精确到秒，正常不会重名；若同秒多次备份（或路径里已有同名文件），
 * 在扩展名前追加 `-2`、`-3` 序号直到不冲突。
 */
export function backupArchiveName(
  sourcePath: string,
  date: Date,
  existingNames: readonly string[] = []
): string {
  const stem = `${backupSourceName(sourcePath) || 'backup'}-${backupTimestamp(date)}`
  const taken = new Set(existingNames)
  let name = `${stem}.zip`
  let seq = 2
  while (taken.has(name)) {
    name = `${stem}-${seq}.zip`
    seq += 1
  }
  return name
}

/** 一次规划整个备份的落盘路径 */
export function planBackup(input: {
  /** 备份目标目录（用户通过对话框选择的文件夹） */
  targetDir: string
  /** 要备份的源文件夹路径 */
  sourcePath: string
  /** 备份时刻 */
  date: Date
  /** 日期子文件夹内已存在的文件名（用于防覆盖）；缺省视为空 */
  existingNames?: readonly string[]
}): BackupPlan {
  const dateDir = joinUnder(input.targetDir, backupDateFolderName(input.date))
  const zipName = backupArchiveName(input.sourcePath, input.date, input.existingNames ?? [])
  return { dateDir, zipName, zipPath: joinUnder(dateDir, zipName) }
}
