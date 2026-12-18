import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { copyDirRecursive, removeDirSafe } from './fs-copy'

const roots: string[] = []

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root) rmSync(root, { recursive: true, force: true })
  }
})

describe('copyDirRecursive', () => {
  it('递归复制目录结构与文件内容', () => {
    const root = mkdtempSync(join(tmpdir(), 'qz-copy-'))
    roots.push(root)
    const src = join(root, 'src')
    mkdirSync(join(src, 'nested'), { recursive: true })
    writeFileSync(join(src, 'a.txt'), 'A')
    writeFileSync(join(src, 'nested', 'b.txt'), 'B')

    const dest = join(root, 'dest')
    copyDirRecursive(src, dest)

    expect(readFileSync(join(dest, 'a.txt'), 'utf8')).toBe('A')
    expect(readFileSync(join(dest, 'nested', 'b.txt'), 'utf8')).toBe('B')
  })

  it('覆盖已存在的同名文件', () => {
    const root = mkdtempSync(join(tmpdir(), 'qz-copy2-'))
    roots.push(root)
    const src = join(root, 'src')
    const dest = join(root, 'dest')
    mkdirSync(src, { recursive: true })
    mkdirSync(dest, { recursive: true })
    writeFileSync(join(src, 'a.txt'), 'new')
    writeFileSync(join(dest, 'a.txt'), 'old')

    copyDirRecursive(src, dest)
    expect(readFileSync(join(dest, 'a.txt'), 'utf8')).toBe('new')
  })

  it('跨盘复制不会崩溃（Windows 上 cpSync 跨盘会导致进程退出）', () => {
    // 源在仓库所在磁盘（E:），目标在系统临时目录（通常为 C:）→ 跨盘
    const src = resolve(process.cwd(), '../../deploy/examples/sample-plugin')
    expect(existsSync(src)).toBe(true)
    const root = mkdtempSync(join(tmpdir(), 'qz-cross-'))
    roots.push(root)
    const dest = join(root, 'sample-plugin')

    copyDirRecursive(src, dest)

    expect(existsSync(join(dest, 'manifest.json'))).toBe(true)
    expect(existsSync(join(dest, 'main.js'))).toBe(true)
    expect(existsSync(join(dest, 'icon.svg'))).toBe(true)
  })
})

describe('removeDirSafe', () => {
  it('删除存在的目录并返回 true', () => {
    const root = mkdtempSync(join(tmpdir(), 'qz-rm-'))
    roots.push(root)
    const target = join(root, 'x')
    mkdirSync(target, { recursive: true })
    expect(removeDirSafe(target)).toBe(true)
    expect(existsSync(target)).toBe(false)
  })

  it('目录不存在时也返回 true', () => {
    expect(removeDirSafe(join(tmpdir(), 'qz-not-exist-dir'))).toBe(true)
  })
})
