/**
 * stdio CLI 的数据目录解析（纯 Node，不依赖 Electron）。
 *
 * 优先级：
 * 1. 命令行 `--data-dir=<path>`
 * 2. 环境变量 `QIZUO_DATA_DIR`
 * 3. 按脚本自身位置推断：脚本目录上两级 + `/data`
 *    - 开发态 `<repo>/apps/desktop/out/mcp/cli.mjs` → `<repo>/apps/desktop/data`
 *    - 打包态 `<安装目录>/resources/mcp/cli.mjs`  → `<安装目录>/data`
 *    目录即使还不存在也用它——路径由 CLI 自身位置决定，回退到工作目录反而会指错地方。
 */

import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface ResolveDataDirOptions {
  argv?: string[]
  env?: NodeJS.ProcessEnv
  /** 脚本自身路径（默认取 import.meta.url 对应文件） */
  scriptPath?: string
  cwd?: string
}

/** 从命令行参数里解析 --data-dir */
export function parseDataDirArg(argv: string[]): string | null {
  for (const arg of argv) {
    if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length).trim()
      if (value) return resolve(value)
    }
    if (arg === '--data-dir') {
      const index = argv.indexOf(arg)
      const next = index >= 0 ? argv[index + 1] : undefined
      if (next && !next.startsWith('--')) return resolve(next)
    }
  }
  return null
}

export function resolveCliDataDir(options: ResolveDataDirOptions = {}): string {
  const argv = options.argv ?? process.argv.slice(2)
  const env = options.env ?? process.env

  const fromArg = parseDataDirArg(argv)
  if (fromArg) return fromArg

  const fromEnv = env.QIZUO_DATA_DIR
  if (fromEnv && fromEnv.trim()) return resolve(fromEnv.trim())

  try {
    const scriptPath = options.scriptPath ?? fileURLToPath(import.meta.url)
    const scriptDir = dirname(scriptPath)
    return join(dirname(dirname(scriptDir)), 'data')
  } catch {
    // 取不到脚本路径时兜底到当前工作目录
    const cwd = options.cwd ?? process.cwd()
    return join(cwd, 'data')
  }
}
