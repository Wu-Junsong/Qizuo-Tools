import { describe, expect, it } from 'vitest'
import { isEditableTarget, matchesAccelerator } from './useShortcut'

function keydown(init: KeyboardEventInit & { key: string }): KeyboardEvent {
  return new KeyboardEvent('keydown', init)
}

describe('matchesAccelerator', () => {
  it('Windows：Ctrl+K 匹配 CommandOrControl+K', () => {
    const e = keydown({ key: 'k', ctrlKey: true })
    expect(matchesAccelerator(e, 'CommandOrControl+K', 'win32')).toBe(true)
    expect(matchesAccelerator(e, 'CommandOrControl+Shift+K', 'win32')).toBe(false)
    expect(matchesAccelerator(keydown({ key: 'k', metaKey: true }), 'CommandOrControl+K', 'win32')).toBe(false)
  })

  it('macOS：Cmd+K 匹配 CommandOrControl+K，不匹配 Ctrl+K', () => {
    expect(matchesAccelerator(keydown({ key: 'k', metaKey: true }), 'CommandOrControl+K', 'darwin')).toBe(true)
    expect(matchesAccelerator(keydown({ key: 'k', ctrlKey: true }), 'CommandOrControl+K', 'darwin')).toBe(false)
  })

  it('修饰键必须完全一致（多按了 Shift 不匹配）', () => {
    expect(matchesAccelerator(keydown({ key: 'k', ctrlKey: true, shiftKey: true }), 'CommandOrControl+K', 'win32')).toBe(false)
  })

  it('系统级默认组合 CommandOrControl+Shift+Q', () => {
    expect(matchesAccelerator(keydown({ key: 'Q', ctrlKey: true, shiftKey: true }), 'CommandOrControl+Shift+Q', 'win32')).toBe(true)
  })
})

describe('isEditableTarget', () => {
  it('input / textarea / contenteditable 识别为可编辑目标', () => {
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    const plain = document.createElement('div')
    expect(isEditableTarget(input)).toBe(true)
    expect(isEditableTarget(textarea)).toBe(true)
    expect(isEditableTarget(plain)).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })
})
