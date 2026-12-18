import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RENAME_RULE,
  detectConflicts,
  detectExisting,
  previewRename,
  validateFileName,
  type RenameRule
} from './rename'

const rule = (patch: Partial<RenameRule> = {}): RenameRule => ({
  ...DEFAULT_RENAME_RULE,
  ...patch,
  numbering: { ...DEFAULT_RENAME_RULE.numbering, ...(patch.numbering ?? {}) }
})

describe('validateFileName', () => {
  it('拒绝非法字符与空名', () => {
    expect(validateFileName('a/b')).not.toBe('')
    expect(validateFileName('')).not.toBe('')
    expect(validateFileName('..')).not.toBe('')
    expect(validateFileName('正常名称.txt')).toBe('')
  })
})

describe('previewRename', () => {
  it('查找替换', () => {
    const r = previewRename('IMG_001.jpg', rule({ find: 'IMG', replace: '照片' }), 0)
    expect(r.next).toBe('照片_001.jpg')
    expect(r.changed).toBe(true)
  })

  it('正则替换支持分组', () => {
    const r = previewRename('a1-b2.txt', rule({ find: '([a-z])(\\d)', replace: '$2$1', useRegex: true }), 0)
    expect(r.next).toBe('1a-2b.txt')
  })

  it('正则无效时给出错误且不改名', () => {
    const r = previewRename('a.txt', rule({ find: '[', replace: 'x', useRegex: true }), 0)
    expect(r.error).not.toBe('')
    expect(r.next).toBe('a.txt')
    expect(r.changed).toBe(false)
  })

  it('大小写转换', () => {
    expect(previewRename('AbC.txt', rule({ caseMode: 'lower' }), 0).next).toBe('abc.txt')
    expect(previewRename('AbC.txt', rule({ caseMode: 'upper' }), 0).next).toBe('ABC.TXT')
  })

  it('前缀与后缀', () => {
    expect(previewRename('a.txt', rule({ prefix: '新_', suffix: '_bak' }), 0).next).toBe('新_a.txt_bak')
  })

  it('序号按索引递增，可补零', () => {
    const r = rule({ numbering: { enabled: true, start: 1, step: 2, digits: 3, position: 'prefix' } })
    expect(previewRename('a.txt', r, 0).next).toBe('001a.txt')
    expect(previewRename('a.txt', r, 1).next).toBe('003a.txt')
    expect(previewRename('a.txt', r, 2).next).toBe('005a.txt')
  })

  it('序号后置', () => {
    const r = rule({ numbering: { enabled: true, start: 10, step: 1, digits: 2, position: 'suffix' } })
    expect(previewRename('a.txt', r, 0).next).toBe('a.txt10')
  })

  it('结果含非法字符时报错', () => {
    const r = previewRename('a.txt', rule({ find: 'a', replace: 'x/y' }), 0)
    expect(r.error).not.toBe('')
  })
})

describe('detectConflicts', () => {
  it('找出重名', () => {
    const conflicts = detectConflicts([
      { original: 'a.txt', next: 'same.txt' },
      { original: 'b.txt', next: 'same.txt' }
    ])
    expect(conflicts.get('same.txt')).toBe(2)
  })

  it('无冲突时为空', () => {
    expect(detectConflicts([{ original: 'a', next: 'b' }]).size).toBe(0)
  })
})

describe('detectExisting', () => {
  it('目标名被未参与改名的文件占用时报冲突', () => {
    const used = detectExisting([{ original: 'a.txt', next: 'b.txt' }], ['a.txt', 'b.txt'])
    expect(used.has('b.txt')).toBe(true)
  })

  it('目标名是另一个待改名文件的原名时不冲突', () => {
    const used = detectExisting(
      [
        { original: 'a.txt', next: 'b.txt' },
        { original: 'b.txt', next: 'c.txt' }
      ],
      ['a.txt', 'b.txt']
    )
    expect(used.size).toBe(0)
  })
})
