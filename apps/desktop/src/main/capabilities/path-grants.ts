import { resolve, sep } from 'node:path'

/**
 * 路径授权登记表。
 *
 * 宿主只在用户**通过系统对话框明确选择过**某个路径之后，才把该路径（或其所在目录）
 * 登记进来；后续的 listDirectory / rename / writeFile 只能作用于已登记的范围。
 *
 * 这样即便插件拿到了任意路径字符串，也无法越过用户在对话框里的授权范围，
 * 延续了「路径只能由 main 的对话框产生」这一安全约束。
 */
export class PathGrantRegistry {
  private readonly roots = new Set<string>()

  /** 授权一个路径（文件本身，或目录及其全部子路径） */
  grant(path: string): void {
    const p = this.normalize(path)
    if (p) this.roots.add(p)
  }

  /** 授权某个文件所在目录（文件本身已授权时使用） */
  grantParentOf(path: string): void {
    const p = this.normalize(path)
    if (!p) return
    const idx = p.lastIndexOf(sep)
    if (idx <= 0) return
    this.roots.add(p.slice(0, idx))
  }

  /** 目标路径是否落在已授权范围内 */
  isGranted(path: string): boolean {
    const p = this.normalize(path)
    if (!p) return false
    for (const root of this.roots) {
      if (p === root) return true
      if (p.startsWith(root.endsWith(sep) ? root : root + sep)) return true
    }
    return false
  }

  private normalize(path: string): string {
    if (typeof path !== 'string' || path.length === 0) return ''
    try {
      const r = resolve(path)
      // Windows 路径大小写不敏感，比较时统一小写
      return process.platform === 'win32' ? r.toLowerCase() : r
    } catch {
      return ''
    }
  }
}
