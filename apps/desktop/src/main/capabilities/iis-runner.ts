import { execFile } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError, type IisExecResult } from '@qizuo/plugin-sdk'

/**
 * IIS 管理 PowerShell 执行器。
 *
 * 全部脚本经 `-EncodedCommand`（UTF-16LE Base64）传入，彻底规避多层引号转义问题：
 * - 管理员身份：直接执行，脚本把控制台输出编码设为 UTF-8，stdout 即脚本输出；
 * - 非管理员：包一层 `Start-Process -Verb RunAs`（UAC 提权），脚本输出经 UTF-8
 *   临时文件回传（提权子进程的 stdout 无法被父进程捕获）。
 */

const DEFAULT_IIS_TIMEOUT_MS = 60_000
const MIN_TIMEOUT_MS = 3_000
const MAX_IIS_TIMEOUT_MS = 30 * 60_000
const MAX_BUFFER = 32 * 1024 * 1024

let powershellPath: string | null = null
let adminCached: boolean | null = null

function resolvePowershell(): string {
  if (powershellPath) return powershellPath
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  powershellPath = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return powershellPath
}

/** PowerShell `-EncodedCommand` 要求的编码：UTF-16LE 的 Base64 */
function toEncodedCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

interface PsRunResult {
  code: number
  stdout: string
  stderr: string
  timedOut: boolean
}

function execPs(args: string[], timeoutMs: number): Promise<PsRunResult> {
  return new Promise((resolve) => {
    execFile(
      resolvePowershell(),
      args,
      {
        timeout: Math.max(MIN_TIMEOUT_MS, timeoutMs),
        maxBuffer: MAX_BUFFER,
        windowsHide: true,
        encoding: 'utf8'
      },
      (error, stdout, stderr) => {
        const killed = Boolean((error as { killed?: boolean } | null)?.killed)
        const raw = (error as { code?: unknown } | null)?.code
        const code = typeof raw === 'number' ? raw : error ? 1 : 0
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut: killed })
      }
    )
  })
}

/** 管理员判定（进程生命周期内缓存；本应用未重启时 UAC 状态不变） */
async function isAdmin(): Promise<boolean> {
  if (adminCached !== null) return adminCached
  const res = await execPs(
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'
    ],
    15_000
  )
  adminCached = res.stdout.trim().toLowerCase() === 'true'
  return adminCached
}

/**
 * 执行 IIS 管理 PowerShell 脚本，返回脚本输出。
 *
 * 约定：脚本输出单份 JSON 信封（由 shared/toolkit/iis.ts 构建与解析），
 * 脚本开头自行设置 `[Console]::OutputEncoding = UTF8`（管理员直连路径依赖 stdout 编码正确）。
 *
 * elevate 为 false 时即使非管理员也直接执行（只读查询脚本不弹 UAC）；
 * elevate 为 true 且当前非管理员时，经 UAC 提权执行并回读临时文件。
 */
export async function runIisScript(
  script: string,
  timeoutMs = DEFAULT_IIS_TIMEOUT_MS,
  elevate = false
): Promise<IisExecResult> {
  if (process.platform !== 'win32') {
    throw new AppError('PLATFORM_UNSUPPORTED', 'IIS 管理仅支持 Windows')
  }
  if (typeof script !== 'string' || !script.trim()) {
    throw new AppError('INVALID_ARG', '缺少 IIS 管理脚本')
  }
  const timeout = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_IIS_TIMEOUT_MS, timeoutMs))

  if (!elevate || (await isAdmin())) {
    const res = await execPs(
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', toEncodedCommand(script)],
      timeout
    )
    if (res.timedOut) {
      throw new AppError('INTERNAL_ERROR', 'IIS 操作超时已中止；功能组件部署可能已部分完成，可在「部署」页重新查询状态')
    }
    return { stdout: res.stdout, timedOut: false }
  }

  // 非管理员：经 UAC 提权执行，输出写临时文件后回读
  const outFile = join(tmpdir(), `qz-iis-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`)
  const escapedOut = outFile.replace(/'/g, "''")
  const inner = [
    "$ErrorActionPreference = 'Continue'",
    '$lines = @(& {',
    script,
    '})',
    '$text = ($lines -join [Environment]::NewLine)',
    "if (-not $text) { $text = '{\"ok\":false,\"error\":\"脚本未产生输出\"}' }",
    `[IO.File]::WriteAllText('${escapedOut}', $text, (New-Object System.Text.UTF8Encoding($true)))`
  ].join('\n')
  const outerCmd =
    `Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList ` +
    `'-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${toEncodedCommand(inner)}'`

  const outer = await execPs(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', outerCmd], timeout + 60_000)
  let text = ''
  try {
    text = await readFile(outFile, 'utf8')
  } catch {
    // 文件不存在：UAC 被取消或子进程异常退出
  }
  await rm(outFile, { force: true }).catch(() => {})
  if (!text) {
    if (outer.timedOut) {
      throw new AppError('INTERNAL_ERROR', 'IIS 操作超时已中止；功能组件部署可能已部分完成，可在「部署」页重新查询状态')
    }
    throw new AppError('PERMISSION_DENIED', '管理员授权被取消或未完成，无法执行该 IIS 操作')
  }
  return { stdout: text, timedOut: false }
}
