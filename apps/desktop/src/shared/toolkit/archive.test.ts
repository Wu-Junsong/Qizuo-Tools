import { describe, expect, it } from 'vitest'
import {
  ARCHIVE_FORMATS,
  buildCompressCommand,
  buildExtractCommand,
  buildListCommand,
  formatSize,
  parseArchiveListing
} from './archive'

describe('buildCompressCommand', () => {
  it('按格式拼出 7z a 命令', () => {
    const cmd = buildCompressCommand(
      'C:\\out\\a.zip',
      ['C:\\src\\x.txt'],
      { format: 'zip', level: 5, includeHidden: true, depth: 0 }
    )
    expect(cmd.command).toBe('7z.exe')
    expect(cmd.args[0]).toBe('a')
    expect(cmd.args).toContain('-tzip')
    expect(cmd.args).toContain('-mx5')
    expect(cmd.args).toContain('C:\\out\\a.zip')
    expect(cmd.args).toContain('C:\\src\\x.txt')
    expect(cmd.args).not.toContain('-xr!')
  })

  it('不包含隐藏文件时追加开关', () => {
    const cmd = buildCompressCommand('C:\\out\\a.7z', ['C:\\src'], {
      format: '7z',
      level: 9,
      includeHidden: false,
      depth: 0
    })
    expect(cmd.args).toContain('-t7z')
    expect(cmd.args).toContain('-mx9')
    expect(cmd.args).toContain('-xr!')
  })

  it('压缩级别被限制在 0~9', () => {
    const cmd = buildCompressCommand('a.zip', ['b'], {
      format: 'zip',
      level: 99,
      includeHidden: true,
      depth: 0
    })
    expect(cmd.args).toContain('-mx9')
  })
})

describe('buildExtractCommand / buildListCommand', () => {
  it('解压命令带 -o 输出目录', () => {
    const cmd = buildExtractCommand('C:\\a.zip', 'C:\\out')
    expect(cmd.args).toContain('x')
    expect(cmd.args).toContain('-oC:\\out')
    expect(cmd.args).toContain('C:\\a.zip')
  })

  it('列表命令用 l -slt', () => {
    const cmd = buildListCommand('C:\\a.zip')
    expect(cmd.args).toEqual(['l', '-slt', 'C:\\a.zip'])
  })
})

describe('parseArchiveListing', () => {
  it('解析 -slt 键值输出', () => {
    const stdout = [
      'Path = C:\\a.zip',
      'Size = 1024',
      'Modified = 2026-01-02 03:04:05',
      '',
      'Path = folder',
      'Size = 0',
      'Folder = +',
      '',
      'Path = folder\\b.txt',
      'Size = 12',
      'Modified = 2026-01-02 03:04:06'
    ].join('\n')
    const entries = parseArchiveListing(stdout)
    expect(entries.length).toBeGreaterThanOrEqual(2)
    const file = entries.find((e) => e.path.endsWith('b.txt'))
    expect(file?.size).toBe(12)
    expect(file?.folder).toBe(false)
    const dir = entries.find((e) => e.path === 'folder')
    expect(dir?.folder).toBe(true)
  })

  it('空输出返回空数组', () => {
    expect(parseArchiveListing('')).toEqual([])
  })
})

describe('formatSize', () => {
  it('按单位格式化', () => {
    expect(formatSize(0)).toBe('0 B')
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(1536)).toBe('1.5 KB')
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
  })
})

describe('ARCHIVE_FORMATS', () => {
  it('每种格式都有 7z 类型与扩展名', () => {
    for (const f of ARCHIVE_FORMATS) {
      expect(f.type.length).toBeGreaterThan(0)
      expect(f.ext.length).toBeGreaterThan(0)
    }
  })
})
