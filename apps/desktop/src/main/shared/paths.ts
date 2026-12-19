import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { copyDirRecursive } from './fs-copy'

/** 运行时资源根目录：dev = apps/desktop/resources；prod = process.resourcesPath/resources */
export function resourcePath(...parts: string[]): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'resources', ...parts)
    : join(app.getAppPath(), 'resources', ...parts)
}

/** 插件开发指南（R-69）：dev 仓库 docs/；prod resources/docs/ */
export function guidePath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'docs', 'plugin-dev-guide.md')
    : join(app.getAppPath(), '..', '..', 'docs', 'plugin-dev-guide.md')
}

/** 示例插件目录（R-69）：dev deploy/examples/sample-plugin；prod resources/examples/sample-plugin */
export function examplesDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'examples', 'sample-plugin')
    : join(app.getAppPath(), '..', '..', 'deploy', 'examples', 'sample-plugin')
}

/**
 * MCP stdio 入口（纯 Node CLI）的路径。
 * - 打包后：process.resourcesPath/mcp/cli.mjs（随安装包分发的 extraResource）
 * - 开发时：apps/desktop/out/mcp/cli.mjs
 */
export function mcpCliPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'mcp', 'cli.mjs')
    : join(app.getAppPath(), 'out', 'mcp', 'cli.mjs')
}

/**
 * 业务数据根目录（数据库 / 日志 / 本地插件 / 备份都在这里）：
 * - 打包后：系统用户数据目录下的 data
 *   Windows: %APPDATA%\Qizuo Toolbox\data
 *   macOS:   ~/Library/Application Support/Qizuo Toolbox/data
 *   不能放在安装目录：macOS 的 .app 包内只读，且卸载删目录时会连带删掉用户数据
 * - 开发时：apps/desktop/data（离开 AppData，便于查看与清理）
 */
export function dataRootDir(): string {
  return app.isPackaged ? join(app.getPath('userData'), 'data') : join(app.getAppPath(), 'data')
}

export function isDirWritable(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true })
    const probe = join(dir, `.qizuo-write-test-${process.pid}`)
    writeFileSync(probe, '')
    unlinkSync(probe)
    return true
  } catch {
    return false
  }
}

/**
 * 解析数据目录：优先安装目录/data；若安装目录不可写（如装在只读位置），回退到 Electron userData（AppData）。
 * legacyDir 用于从旧版 AppData 数据目录一次性迁移。
 */
export function resolveDataDir(): { dir: string; legacyDir: string; usedFallback: boolean } {
  const preferred = dataRootDir()
  const legacyDir = app.getPath('userData')
  if (isDirWritable(preferred)) return { dir: preferred, legacyDir, usedFallback: false }
  return { dir: legacyDir, legacyDir, usedFallback: true }
}

/**
 * 旧版数据（%APPDATA%/Qizuo Toolbox）一次性迁移：仅当新目录尚无数据库且旧目录有数据库时，
 * 复制 qizuo.db*（含 WAL/迁移备份/损坏备份）、plugins 与 logs 目录；不删除旧文件。
 */
export function migrateLegacyData(dir: string, legacyDir: string, log: (detail: string) => void): void {
  if (dir === legacyDir) return
  try {
    if (existsSync(join(dir, 'qizuo.db'))) return
    if (!existsSync(join(legacyDir, 'qizuo.db'))) return
    let copied = 0
    for (const name of readdirSync(legacyDir)) {
      const src = join(legacyDir, name)
      if (name.startsWith('qizuo.')) {
        copyFileSafe(src, join(dir, name))
        copied += 1
      } else if (name === 'plugins' || name === 'logs') {
        const dest = join(dir, name)
        if (!existsSync(dest)) {
          copyDirRecursive(src, dest)
          copied += 1
        }
      }
    }
    log(`已从旧数据目录迁移 ${copied} 项到 ${dir}`)
  } catch (err) {
    log(`旧数据迁移失败（已忽略）：${err instanceof Error ? err.message : String(err)}`)
  }
}

/** 单文件复制（跨盘安全） */
function copyFileSafe(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(src, dest)
}

export function databasePath(userDataDir: string): string {
  return join(userDataDir, 'qizuo.db')
}

export function logsDir(userDataDir: string): string {
  return join(userDataDir, 'logs')
}

export function pluginsDir(userDataDir: string): string {
  return join(userDataDir, 'plugins')
}
