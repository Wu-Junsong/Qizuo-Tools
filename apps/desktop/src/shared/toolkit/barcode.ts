/**
 * 条码 / 二维码相关的纯逻辑（编码格式定义、校验位、内容校验）。
 */

export type CodeKind = 'qr' | 'code128' | 'ean13' | 'ean8' | 'upca' | 'code39'

export interface CodeFormat {
  value: CodeKind
  label: string
  /** 编码格式说明 */
  hint: string
}

export const CODE_FORMATS: CodeFormat[] = [
  { value: 'qr', label: '二维码（QR Code）', hint: '可存数字、字母、汉字与二进制，容量最大' },
  { value: 'code128', label: 'Code 128', hint: '连续数字与字母，工业场景最常用' },
  { value: 'ean13', label: 'EAN-13', hint: '13 位商品条码（12 位数据 + 1 位校验位）' },
  { value: 'ean8', label: 'EAN-8', hint: '8 位商品条码（7 位数据 + 1 位校验位）' },
  { value: 'upca', label: 'UPC-A', hint: '12 位商品条码（11 位数据 + 1 位校验位）' },
  { value: 'code39', label: 'Code 39', hint: '仅大写字母、数字与 - . $ / + % 空格' }
]

export interface CodeValidation {
  valid: boolean
  error: string
}

/** 是否只含数字 */
export function isNumeric(text: string): boolean {
  return /^\d+$/.test(text)
}

/** EAN / EAN-8 校验位：按「奇数位权重 1、偶数位权重 3」求和后补到 10 的整数倍 */
export function eanChecksum(digits: string): number {
  const sum = digits
    .split('')
    .reduce((acc, ch, i) => acc + Number(ch) * (i % 2 === 0 ? 1 : 3), 0)
  return (10 - (sum % 10)) % 10
}

/**
 * UPC-A 校验位。
 * UPC-A 的 11 位数据等价于 EAN-13 去掉首位校验位，因此在前面补 0 后按 EAN 规则计算。
 */
export function upcChecksum(digits: string): number {
  return eanChecksum(`0${digits}`)
}

/** 校验位是否正确 */
export function hasValidChecksum(digits: string): boolean {
  if (digits.length < 2 || !isNumeric(digits)) return false
  const body = digits.slice(0, -1)
  return eanChecksum(body) === Number(digits[digits.length - 1])
}

/** 按编码格式校验内容 */
export function validateCodeContent(kind: CodeKind, text: string): CodeValidation {
  const value = text.trim()
  if (!value) return { valid: false, error: '内容不能为空' }
  if (kind === 'qr') return { valid: true, error: '' }

  if (kind === 'code39') {
    if (!/^[0-9A-Z\-.$/%+ ]+$/.test(value)) {
      return { valid: false, error: 'Code 39 只支持大写字母、数字与 - . $ / + % 空格' }
    }
    return { valid: true, error: '' }
  }

  if (kind === 'code128') {
    // JsBarcode 的 CODE128 支持 ASCII 0~127
    for (const ch of value) {
      if (ch.charCodeAt(0) > 127) {
        return { valid: false, error: 'Code 128 不支持中文等非 ASCII 字符' }
      }
    }
    return { valid: true, error: '' }
  }

  const rules: Record<
    'ean13' | 'ean8' | 'upca',
    { dataLen: number; fullLen: number; label: string }
  > = {
    ean13: { dataLen: 12, fullLen: 13, label: 'EAN-13' },
    ean8: { dataLen: 7, fullLen: 8, label: 'EAN-8' },
    upca: { dataLen: 11, fullLen: 12, label: 'UPC-A' }
  }
  const rule = rules[kind]
  if (!isNumeric(value)) return { valid: false, error: `${rule.label} 只能包含数字` }
  if (value.length === rule.dataLen) return { valid: true, error: '' }
  if (value.length === rule.fullLen) {
    const expected =
      kind === 'upca' ? upcChecksum(value.slice(0, -1)) : eanChecksum(value.slice(0, -1))
    if (Number(value[value.length - 1]) !== expected) {
      return { valid: false, error: `${rule.label} 校验位不正确（应为 ${expected}）` }
    }
    return { valid: true, error: '' }
  }
  return {
    valid: false,
    error: `${rule.label} 需要 ${rule.dataLen} 位数据或 ${rule.fullLen} 位（含校验位），当前是 ${value.length} 位`
  }
}
