import { describe, expect, it } from 'vitest'
import {
  eanChecksum,
  hasValidChecksum,
  isNumeric,
  upcChecksum,
  validateCodeContent
} from './barcode'

describe('isNumeric', () => {
  it('只接受纯数字', () => {
    expect(isNumeric('12345')).toBe(true)
    expect(isNumeric('12a')).toBe(false)
    expect(isNumeric('')).toBe(false)
  })
})

describe('eanChecksum', () => {
  it('计算 EAN-13 校验位', () => {
    // 400638133393 → 校验位 1
    expect(eanChecksum('400638133393')).toBe(1)
  })

  it('计算 EAN-8 校验位', () => {
    expect(eanChecksum('9638507')).toBe(4)
  })
})

describe('hasValidChecksum', () => {
  it('校验位正确', () => {
    expect(hasValidChecksum('4006381333931')).toBe(true)
  })

  it('校验位错误', () => {
    expect(hasValidChecksum('4006381333930')).toBe(false)
  })
})

describe('validateCodeContent', () => {
  it('二维码只要求非空', () => {
    expect(validateCodeContent('qr', 'hello').valid).toBe(true)
    expect(validateCodeContent('qr', '  ').valid).toBe(false)
  })

  it('Code 39 拒绝小写', () => {
    expect(validateCodeContent('code39', 'ABC123').valid).toBe(true)
    expect(validateCodeContent('code39', 'abc123').valid).toBe(false)
  })

  it('Code 128 拒绝中文', () => {
    expect(validateCodeContent('code128', 'ABC-123').valid).toBe(true)
    expect(validateCodeContent('code128', '中文').valid).toBe(false)
  })

  it('EAN-13 校验位与长度', () => {
    expect(validateCodeContent('ean13', '4006381333931').valid).toBe(true)
    expect(validateCodeContent('ean13', '400638133393').valid).toBe(true)
    expect(validateCodeContent('ean13', '4006381333931').error).toBe('')
    expect(validateCodeContent('ean13', '4006381333930').error).toContain('校验位')
    expect(validateCodeContent('ean13', 'abcdefghijklm').error).toContain('数字')
  })

  it('UPC-A 校验位', () => {
    expect(upcChecksum('03600029145')).toBe(2)
    expect(validateCodeContent('upca', '036000291452').valid).toBe(true)
    expect(validateCodeContent('upca', '036000291453').valid).toBe(false)
  })
})
