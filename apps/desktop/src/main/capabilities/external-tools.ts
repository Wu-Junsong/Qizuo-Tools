import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 外部程序白名单。
 *
 * 插件只能执行这里登记的可执行程序，且路径由**宿主**解析，
 * 插件无法指定任意可执行文件路径——否则等于给了插件任意代码执行能力。
 */
export const ALLOWED_EXTERNAL_TOOLS = ['7z.exe'] as const

export type ExternalToolName = (typeof ALLOWED_EXTERNAL_TOOLS)[number]

export function isAllowedExternalTool(name: string): name is ExternalToolName {
  return (ALLOWED_EXTERNAL_TOOLS as readonly string[]).includes(name.toLowerCase())
}

/** 应用内置 7-Zip 的位置（打包配置 extraResources 已把 resources/ 原样带上） */
function bundledSevenZip(): string | null {
  const candidates = [
    // 打包后：process.resourcesPath/resources/7zip/7z.exe
    process.resourcesPath ? join(process.resourcesPath, 'resources', '7zip', '7z.exe') : '',
    // 开发 / 单测（cwd = apps/desktop）
    join(process.cwd(), 'resources', '7zip', '7z.exe')
  ]
  for (const full of candidates) {
    if (!full) continue
    try {
      if (existsSync(full)) return full
    } catch {
      // 忽略非法路径
    }
  }
  return null
}

function pathDirs(): string[] {
  const raw = process.env.PATH ?? ''
  const sep = process.platform === 'win32' ? ';' : ':'
  return raw
    .split(sep)
    .map((d) => d.trim())
    .filter(Boolean)
}

/** 常见安装目录候选（PATH 之外）；内置版缺失时兜底 */
function candidateDirs(): string[] {
  const dirs: string[] = []
  if (process.platform !== 'win32') return dirs
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const localAppData = process.env.LOCALAPPDATA ?? ''
  dirs.push(join(programFiles, '7-Zip'), join(programFilesX86, '7-Zip'))
  if (localAppData) dirs.push(join(localAppData, 'Programs', '7-Zip'))
  return dirs
}

function findInDirs(tool: string, dirs: string[]): string | null {
  for (const dir of dirs) {
    try {
      const full = join(dir, tool)
      if (existsSync(full)) return full
    } catch {
      // 忽略非法路径
    }
  }
  return null
}

/**
 * 解析白名单程序的真实路径；未找到返回 null。
 *
 * 7-Zip 优先用应用内置版（免安装），缺失时回退用户本机安装。
 */
export async function resolveExternalTool(tool: string): Promise<string | null> {
  const name = tool.toLowerCase()
  if (!isAllowedExternalTool(name)) return null
  return bundledSevenZip() ?? findInDirs(name, [...pathDirs(), ...candidateDirs()])
}
