/**
 * 批量重命名规则引擎（纯逻辑，渲染层与 MCP 共用）。
 */

export type CaseMode = 'none' | 'lower' | 'upper'

export interface NumberingRule {
  enabled: boolean
  /** 起始序号 */
  start: number
  /** 步长 */
  step: number
  /** 补零位数 */
  digits: number
  /** 序号位置 */
  position: 'prefix' | 'suffix'
}

export interface RenameRule {
  /** 查找文本（正则模式下为表达式） */
  find: string
  /** 替换文本（正则模式下支持 $1 / $&） */
  replace: string
  /** 是否把「查找」当作正则表达式 */
  useRegex: boolean
  /** 固定前缀 */
  prefix: string
  /** 固定后缀 */
  suffix: string
  /** 大小写转换 */
  caseMode: CaseMode
  /** 序号 */
  numbering: NumberingRule
}

export interface RenamePreview {
  original: string
  next: string
  changed: boolean
  error: string
}

export const DEFAULT_RENAME_RULE: RenameRule = {
  find: '',
  replace: '',
  useRegex: false,
  prefix: '',
  suffix: '',
  caseMode: 'none',
  numbering: { enabled: false, start: 1, step: 1, digits: 3, position: 'prefix' }
}

/** Windows / macOS 常见非法文件名字符 */
const ILLEGAL_CHARS = /[\\/:*?"<>|]/

/** 是否包含控制字符（0x00~0x1F） */
function hasControlChar(name: string): boolean {
  for (let i = 0; i < name.length; i++) {
    if (name.charCodeAt(i) < 32) return true
  }
  return false
}

/** 检查新文件名是否合法 */
export function validateFileName(name: string): string {
  if (!name.trim()) return '文件名不能为空'
  if (name === '.' || name === '..') return '文件名不合法'
  if (ILLEGAL_CHARS.test(name)) return '文件名含有非法字符 \\ / : * ? " < > |'
  if (hasControlChar(name)) return '文件名含有控制字符'
  if (name.endsWith('.') || name.endsWith(' ')) return '文件名不能以空格或点结尾'
  if (name.length > 255) return '文件名过长'
  return ''
}

/** 按规则计算新文件名 */
export function previewRename(original: string, rule: RenameRule, index: number): RenamePreview {
  let name = original
  let error = ''

  if (rule.find) {
    if (rule.useRegex) {
      try {
        const re = new RegExp(rule.find, 'g')
        name = name.replace(re, rule.replace)
      } catch (err) {
        return {
          original,
          next: original,
          changed: false,
          error: err instanceof Error ? `正则无效：${err.message}` : '正则无效'
        }
      }
    } else {
      name = name.split(rule.find).join(rule.replace)
    }
  }

  if (rule.caseMode === 'lower') name = name.toLowerCase()
  if (rule.caseMode === 'upper') name = name.toUpperCase()

  if (rule.numbering.enabled) {
    const n = rule.numbering.start + rule.numbering.step * Math.max(0, index)
    const seq = String(Math.max(0, n)).padStart(Math.max(1, rule.numbering.digits), '0')
    if (rule.numbering.position === 'prefix') name = `${seq}${name}`
    else name = `${name}${seq}`
  }

  name = `${rule.prefix}${name}${rule.suffix}`

  const nameError = validateFileName(name)
  if (nameError) error = nameError

  return { original, next: name, changed: name !== original, error }
}

/** 找出重名冲突（返回新文件名 → 冲突项数量） */
export function detectConflicts(
  items: { original: string; next: string }[]
): Map<string, number> {
  const counter = new Map<string, number>()
  for (const item of items) {
    counter.set(item.next, (counter.get(item.next) ?? 0) + 1)
  }
  const conflicts = new Map<string, number>()
  for (const [name, count] of counter) {
    if (count > 1) conflicts.set(name, count)
  }
  return conflicts
}

/** 目标名是否已被同目录下的其他文件占用 */
export function detectExisting(
  items: { original: string; next: string }[],
  existingNames: string[]
): Set<string> {
  const existing = new Set(existingNames)
  const originals = new Set(items.map((i) => i.original))
  const used = new Set<string>()
  for (const item of items) {
    if (item.original === item.next) continue
    // 目标名与「本次不参与改名的文件」重名才算冲突
    if (existing.has(item.next) && !originals.has(item.next)) used.add(item.next)
  }
  return used
}
