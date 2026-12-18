import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 外部程序白名单。
 *
 * 插件只能执行这里登记的可执行程序，且路径由**宿主**解析，
 * 插件无法指定任意可执行文件路径——否则等于给了插件任意代码执行能力。
 */
export const ALLOWED_EXTERNAL_TOOLS = ['7z.exe', 'es.exe'] as const

export type ExternalToolName = (typeof ALLOWED_EXTERNAL_TOOLS)[number]

export function isAllowedExternalTool(name: string): name is ExternalToolName {
  return (ALLOWED_EXTERNAL_TOOLS as readonly string[]).includes(name.toLowerCase())
}

function pathDirs(): string[] {
  const raw = process.env.PATH ?? ''
  const sep = process.platform === 'win32' ? ';' : ':'
  return raw
    .split(sep)
    .map((d) => d.trim())
    .filter(Boolean)
}

/** 常见安装目录候选（PATH 之外） */
function candidateDirs(tool: ExternalToolName): string[] {
  const dirs: string[] = []
  if (process.platform !== 'win32') return dirs
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const localAppData = process.env.LOCALAPPDATA ?? ''
  const systemDrive = process.env.SystemDrive ?? 'C:'
  if (tool === '7z.exe') {
    dirs.push(join(programFiles, '7-Zip'), join(programFilesX86, '7-Zip'))
    if (localAppData) dirs.push(join(localAppData, 'Programs', '7-Zip'))
  }
  if (tool === 'es.exe') {
    const roots = [programFiles, programFilesX86, localAppData, join(systemDrive, 'Tools')]
    for (const root of roots) {
      if (!root) continue
      dirs.push(join(root, 'Everything'), join(root, 'Everything 1.5a'))
    }
  }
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
 * 定位正在运行的 Everything 的安装目录（ES 工具通常与 Everything.exe 同目录）。
 * 通过 PowerShell 读取进程路径，只读操作。
 */
async function findRunningEverythingDir(): Promise<string | null> {
  if (process.platform !== 'win32') return null
  return new Promise((resolve) => {
    const script =
      "$p = Get-Process -Name Everything -ErrorAction SilentlyContinue | Select-Object -First 1; " +
      'if ($p -and $p.Path) { Split-Path -Parent $p.Path }'
    try {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: 6000, windowsHide: true, encoding: 'utf8' },
        (err, stdout) => {
          if (err) {
            resolve(null)
            return
          }
          const dir = String(stdout).trim()
          resolve(dir || null)
        }
      )
    } catch {
      resolve(null)
    }
  })
}

/**
 * 解析白名单程序的真实路径；未安装返回 null。
 */
export async function resolveExternalTool(tool: string): Promise<string | null> {
  const name = tool.toLowerCase()
  if (!isAllowedExternalTool(name)) return null
  const found = findInDirs(name, [...pathDirs(), ...candidateDirs(name)])
  if (found) return found
  if (name === 'es.exe') {
    const dir = await findRunningEverythingDir()
    if (dir) {
      const full = join(dir, 'es.exe')
      if (existsSync(full)) return full
    }
  }
  return null
}
