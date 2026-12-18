import { copyFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * 递归复制目录。
 *
 * 为什么不直接用 fs.cpSync / fs.cp：
 * 在 Windows 上 `cpSync` 跨盘符复制（如 C: → E:）会直接让 Node 进程崩溃且无任何报错，
 * 而插件导入恰好是「用户任意目录 → 安装目录」的跨盘场景，因此这里改用手写递归。
 *
 * - 只复制普通文件与子目录，跳过符号链接与特殊文件（避免越界与死循环）
 * - 目标已存在时先覆盖同名文件
 */
export function copyDirRecursive(srcDir: string, destDir: string): void {
  mkdirSync(destDir, { recursive: true })
  const entries = readdirSync(srcDir, { withFileTypes: true })
  for (const entry of entries) {
    const src = join(srcDir, entry.name)
    const dest = join(destDir, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      copyDirRecursive(src, dest)
      continue
    }
    if (!entry.isFile()) continue
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(src, dest)
  }
}

/** 删除目录（存在才删），用于安装失败/更新失败时清理临时目录 */
export function removeDirSafe(dir: string): boolean {
  try {
    if (!statSync(dir, { throwIfNoEntry: false })) return true
    rmSync(dir, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}
