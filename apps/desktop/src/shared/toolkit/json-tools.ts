/**
 * JSON 工具集（纯逻辑，渲染层与单测共用，不 import Electron）。
 *
 * 覆盖：转义还原、智能修复（注释 / 单引号 / 尾随逗号 / 裸键名）、报错行号定位、
 * 重复键检测、64 位大整数保护、键名递归排序，以及把上述能力串起来的格式化管线。
 */

/** 缩进方式：2 空格 / 4 空格 / Tab */
export type JsonIndent = '2' | '4' | 'tab'

/** 缩进方式 → JSON.stringify 的缩进参数 */
function indentValue(indent: JsonIndent): string {
  if (indent === 'tab') return '\t'
  return indent === '4' ? '    ' : '  '
}

/** 取指定下标的字符；越界返回空串（配合 noUncheckedIndexedAccess） */
function charAt(text: string, index: number): string {
  return index >= 0 && index < text.length ? (text[index] ?? '') : ''
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f' || ch === '\v'
}

/** 扫描类修复步骤的统一返回 */
interface TextPatch {
  text: string
  /** 改动处数 */
  count: number
}

/* ------------------------------- 一键去转义 ------------------------------- */

const ESCAPE_MAP: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  v: '\v',
  0: '\0',
  '"': '"',
  "'": "'",
  '\\': '\\',
  '/': '/'
}

/**
 * 一键去转义：把日志里被转义过的 JSON 字符串还原成正常文本。
 *
 * 支持 `\n` `\t` `\r` `\b` `\f` `\v` `\/` `\"` `\'` `\\` 与 `\uXXXX`；
 * 无法识别的转义序列原样保留。
 */
export function unescapeText(text: string): string {
  return text.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (match, seq: string) => {
    if (seq.length > 1) {
      const code = Number.parseInt(seq.slice(1), 16)
      return Number.isNaN(code) ? match : String.fromCharCode(code)
    }
    return ESCAPE_MAP[seq] ?? match
  })
}

/* -------------------------------- 智能修复 -------------------------------- */

/** 字符串感知地移除 `//` 与 `/* *\/` 注释（字符串内的斜杠不动） */
function stripComments(text: string): TextPatch {
  let out = ''
  let count = 0
  let index = 0
  let inString = false
  while (index < text.length) {
    const ch = charAt(text, index)
    if (inString) {
      out += ch
      if (ch === '\\') {
        out += charAt(text, index + 1)
        index += 2
        continue
      }
      if (ch === '"' || ch === "'") inString = false
      index++
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = true
      out += ch
      index++
      continue
    }
    if (ch === '/' && charAt(text, index + 1) === '/') {
      // 行注释：保留结尾换行，避免后续行号整体上移
      while (index < text.length && charAt(text, index) !== '\n') index++
      count++
      continue
    }
    if (ch === '/' && charAt(text, index + 1) === '*') {
      index += 2
      while (index < text.length && !(charAt(text, index) === '*' && charAt(text, index + 1) === '/')) {
        index++
      }
      index += 2
      count++
      continue
    }
    out += ch
    index++
  }
  return { text: out, count }
}

/** 单引号字符串 → 双引号字符串（内部双引号转义，`\'` 还原成 `'`） */
function unifyQuotes(text: string): TextPatch {
  let out = ''
  let count = 0
  let index = 0
  while (index < text.length) {
    const ch = charAt(text, index)
    if (ch === '"') {
      // 双引号字符串整段照抄
      out += ch
      index++
      while (index < text.length) {
        const inner = charAt(text, index)
        if (inner === '\\') {
          out += inner + charAt(text, index + 1)
          index += 2
          continue
        }
        out += inner
        index++
        if (inner === '"') break
      }
      continue
    }
    if (ch === "'") {
      count++
      index++
      let body = ''
      while (index < text.length) {
        const inner = charAt(text, index)
        if (inner === '\\') {
          const next = charAt(text, index + 1)
          if (next === "'") body += "'"
          else if (next === '"') body += '\\"'
          else body += '\\' + next
          index += 2
          continue
        }
        if (inner === '"') {
          body += '\\"'
          index++
          continue
        }
        if (inner === "'") {
          index++
          break
        }
        body += inner
        index++
      }
      out += `"${body}"`
      continue
    }
    out += ch
    index++
  }
  return { text: out, count }
}

/** 移除对象 / 数组的尾随逗号（`,}`、`,]`） */
function removeTrailingCommas(text: string): TextPatch {
  let out = ''
  let count = 0
  let index = 0
  let inString = false
  while (index < text.length) {
    const ch = charAt(text, index)
    if (inString) {
      out += ch
      if (ch === '\\') {
        out += charAt(text, index + 1)
        index += 2
        continue
      }
      if (ch === '"') inString = false
      index++
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      index++
      continue
    }
    if (ch === ',') {
      let look = index + 1
      while (look < text.length && isSpace(charAt(text, look))) look++
      const next = charAt(text, look)
      if (next === '}' || next === ']') {
        count++
        index++
        continue
      }
    }
    out += ch
    index++
  }
  return { text: out, count }
}

/** 给未加引号的对象键名补上双引号 */
function quoteUnquotedKeys(text: string): TextPatch {
  let out = ''
  let count = 0
  let index = 0
  let inString = false
  /** 容器栈：'{' 或 '[' */
  const stack: string[] = []
  /** 当前是否处于「对象键名」位置 */
  let expectKey = false
  while (index < text.length) {
    const ch = charAt(text, index)
    if (inString) {
      out += ch
      if (ch === '\\') {
        out += charAt(text, index + 1)
        index += 2
        continue
      }
      if (ch === '"') inString = false
      index++
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      index++
      continue
    }
    if (ch === '{') {
      stack.push('{')
      expectKey = true
      out += ch
      index++
      continue
    }
    if (ch === '[') {
      stack.push('[')
      expectKey = false
      out += ch
      index++
      continue
    }
    if (ch === '}' || ch === ']') {
      stack.pop()
      expectKey = false
      out += ch
      index++
      continue
    }
    if (ch === ',') {
      expectKey = stack[stack.length - 1] === '{'
      out += ch
      index++
      continue
    }
    if (expectKey && /[A-Za-z_$]/.test(ch)) {
      let end = index
      while (end < text.length && /[A-Za-z0-9_$]/.test(charAt(text, end))) end++
      const word = text.slice(index, end)
      let look = end
      while (look < text.length && isSpace(charAt(text, look))) look++
      if (charAt(text, look) === ':') {
        out += `"${word}"`
        count++
        expectKey = false
        index = end
        continue
      }
    }
    out += ch
    if (!isSpace(ch)) expectKey = false
    index++
  }
  return { text: out, count }
}

export interface RepairResult {
  /** 修复后的文本 */
  text: string
  /** 修复项说明（按类别聚合） */
  fixes: string[]
  /** 修复处数合计 */
  count: number
}

/**
 * 智能修复：把「类 JSON」文本修成标准 JSON。
 *
 * 依次处理注释、单引号字符串、尾随逗号、未加引号的键名，
 * 返回修复项列表供界面提示「已修复 N 处」。
 */
export function repairJson(text: string): RepairResult {
  const steps: Array<[string, (value: string) => TextPatch]> = [
    ['移除注释', stripComments],
    ['单引号改双引号', unifyQuotes],
    ['移除尾随逗号', removeTrailingCommas],
    ['补全键名引号', quoteUnquotedKeys]
  ]
  let current = text
  let count = 0
  const fixes: string[] = []
  for (const [label, patch] of steps) {
    const result = patch(current)
    current = result.text
    if (result.count > 0) {
      count += result.count
      fixes.push(`${label} ${result.count} 处`)
    }
  }
  return { text: current, fixes, count }
}

/* --------------------------------- JSONPath -------------------------------- */

/** 对象键 → JSONPath 片段（合法标识符用 `.key`，否则用 `["key"]`） */
export function jsonPathOfKey(parent: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
    ? `${parent}.${key}`
    : `${parent}[${JSON.stringify(key)}]`
}

/** 数组下标 → JSONPath 片段 */
export function jsonPathOfIndex(parent: string, index: number): string {
  return `${parent}[${index}]`
}

/* ------------------------------ 重复键检测 ------------------------------ */

export interface DuplicateKeyIssue {
  /** 重复的键名 */
  key: string
  /** 该键所在层级的 JSONPath */
  path: string
  /** 出现次数 */
  count: number
}

interface ScanState {
  text: string
  index: number
  issues: DuplicateKeyIssue[]
}

/** 跳过空白与注释（容错扫描用） */
function skipIgnorable(state: ScanState): void {
  const { text } = state
  while (state.index < text.length) {
    const ch = charAt(text, state.index)
    if (isSpace(ch)) {
      state.index++
      continue
    }
    if (ch === '/' && charAt(text, state.index + 1) === '/') {
      while (state.index < text.length && charAt(text, state.index) !== '\n') state.index++
      continue
    }
    if (ch === '/' && charAt(text, state.index + 1) === '*') {
      state.index += 2
      while (
        state.index < text.length &&
        !(charAt(text, state.index) === '*' && charAt(text, state.index + 1) === '/')
      ) {
        state.index++
      }
      state.index += 2
      continue
    }
    break
  }
}

/** 读取字符串字面量（`"..."` 或 `'...'`），返回内容 */
function readString(state: ScanState): string | null {
  const quote = charAt(state.text, state.index)
  if (quote !== '"' && quote !== "'") return null
  state.index++
  let out = ''
  while (state.index < state.text.length) {
    const ch = charAt(state.text, state.index)
    if (ch === '\\') {
      out += charAt(state.text, state.index + 1)
      state.index += 2
      continue
    }
    if (ch === quote) {
      state.index++
      return out
    }
    out += ch
    state.index++
  }
  return null
}

function scanArray(state: ScanState, path: string): void {
  state.index++ // 跳过 [
  let position = 0
  while (state.index < state.text.length) {
    skipIgnorable(state)
    const ch = charAt(state.text, state.index)
    if (ch === ']') {
      state.index++
      return
    }
    if (ch === '') return
    scanValue(state, jsonPathOfIndex(path, position))
    position++
    skipIgnorable(state)
    const next = charAt(state.text, state.index)
    if (next === ',') {
      state.index++
      continue
    }
    if (next === ']') {
      state.index++
      return
    }
    return
  }
}

function scanObject(state: ScanState, path: string): void {
  state.index++ // 跳过 {
  const counts = new Map<string, number>()
  while (state.index < state.text.length) {
    skipIgnorable(state)
    const ch = charAt(state.text, state.index)
    if (ch === '}') {
      state.index++
      break
    }
    if (ch === '') break
    const before = state.index
    let key: string | null = null
    if (ch === '"' || ch === "'") {
      key = readString(state)
    } else {
      // 裸键名：读到冒号 / 逗号 / 空白为止
      let end = state.index
      while (end < state.text.length && !/[:,\s]/.test(charAt(state.text, end))) end++
      if (end > state.index) {
        key = state.text.slice(state.index, end)
        state.index = end
      }
    }
    if (key === null) {
      if (state.index === before) state.index++
      break
    }
    counts.set(key, (counts.get(key) ?? 0) + 1)
    skipIgnorable(state)
    if (charAt(state.text, state.index) === ':') state.index++
    scanValue(state, jsonPathOfKey(path, key))
    skipIgnorable(state)
    const next = charAt(state.text, state.index)
    if (next === ',') {
      state.index++
      continue
    }
    if (next === '}') {
      state.index++
      break
    }
    break
  }
  for (const [key, count] of counts) {
    if (count > 1) state.issues.push({ key, path: jsonPathOfKey(path, key), count })
  }
}

function scanValue(state: ScanState, path: string): void {
  skipIgnorable(state)
  const ch = charAt(state.text, state.index)
  if (ch === '{') {
    scanObject(state, path)
    return
  }
  if (ch === '[') {
    scanArray(state, path)
    return
  }
  if (ch === '"' || ch === "'") {
    readString(state)
    return
  }
  // 原始值（数字 / true / false / null / 裸词）
  const start = state.index
  while (state.index < state.text.length && !/[,}\]]/.test(charAt(state.text, state.index))) {
    state.index++
  }
  if (state.index === start) state.index++
}

/**
 * 扫描原始文本，检测同一对象层级内重复出现的键。
 *
 * 容错扫描（容忍注释 / 单引号 / 尾随逗号），不阻断格式化，只做提示。
 */
export function detectDuplicateKeys(text: string): DuplicateKeyIssue[] {
  const state: ScanState = { text, index: 0, issues: [] }
  skipIgnorable(state)
  scanValue(state, '$')
  return state.issues
}

/* ------------------------------- 报错定位 ------------------------------- */

export interface JsonErrorLocation {
  /** 行号（1 基） */
  line: number
  /** 列号（1 基） */
  column: number
  /** 字符偏移（0 基），用于把光标放到出错位置 */
  position: number
}

/** 行号 + 列号 → 字符偏移 */
function positionOfLineColumn(text: string, line: number, column: number): number {
  const lines = text.split('\n')
  let offset = 0
  for (let i = 0; i < line - 1 && i < lines.length; i++) offset += (lines[i] ?? '').length + 1
  return Math.min(offset + column - 1, text.length)
}

/** 字符偏移 → 行列号 */
function lineColumnOfPosition(text: string, position: number): { line: number; column: number } {
  const before = text.slice(0, position).split('\n')
  return { line: before.length, column: (before[before.length - 1] ?? '').length + 1 }
}

/**
 * 从 JSON.parse 的错误信息里解析出错位置，并换算成行列号。
 *
 * 兼容 V8 的 `... in JSON at position 42` 与 `... (line 3 column 5)` 两种写法。
 */
export function locateJsonError(message: string, text: string): JsonErrorLocation | null {
  const positionMatch = /position\s+(\d+)/i.exec(message)
  if (positionMatch) {
    const position = Math.min(Math.max(Number(positionMatch[1] ?? '0'), 0), text.length)
    return { ...lineColumnOfPosition(text, position), position }
  }
  const lineColumnMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message)
  if (lineColumnMatch) {
    const line = Math.max(Number(lineColumnMatch[1] ?? '1'), 1)
    const column = Math.max(Number(lineColumnMatch[2] ?? '1'), 1)
    return { line, column, position: positionOfLineColumn(text, line, column) }
  }
  return null
}

/* ----------------------------- 大整数保护 ----------------------------- */

/** 大整数占位前缀（还原时按下标回填原始字面量） */
const BIGINT_PREFIX = '__QZ_BIGINT_'

/** 需要保护的最小整数位数（Number.MAX_SAFE_INTEGER 为 16 位） */
const BIGINT_MIN_DIGITS = 16

export interface BigIntProtection {
  /** 用占位字符串替换长整数后的文本 */
  text: string
  /** 原始数字字面量（下标与占位序号对应） */
  literals: string[]
}

/** 判断该字符是否处于「值」位置（前后是冒号 / 逗号 / 括号 / 文本起始） */
function isValuePosition(prev: string): boolean {
  return prev === '' || prev === ':' || prev === ',' || prev === '[' || prev === '{'
}

function previousNonSpace(text: string): string {
  let index = text.length - 1
  while (index >= 0 && isSpace(charAt(text, index))) index--
  return index >= 0 ? charAt(text, index) : ''
}

/**
 * 64 位大整数保护：把字符串外部的长整数替换成占位字符串，避免 JSON.parse 精度丢失。
 *
 * 输出（格式化 / 压缩）后再用 {@link restoreBigInts} 还原成原始数字字面量。
 */
export function protectBigInts(text: string, minDigits = BIGINT_MIN_DIGITS): BigIntProtection {
  const literals: string[] = []
  let out = ''
  let index = 0
  let inString = false
  while (index < text.length) {
    const ch = charAt(text, index)
    if (inString) {
      out += ch
      if (ch === '\\') {
        out += charAt(text, index + 1)
        index += 2
        continue
      }
      if (ch === '"' || ch === "'") inString = false
      index++
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = true
      out += ch
      index++
      continue
    }
    const negative = ch === '-' && /[0-9]/.test(charAt(text, index + 1))
    if (/[0-9]/.test(ch) || negative) {
      const start = index
      const digitsStart = negative ? index + 1 : index
      let end = digitsStart
      while (/[0-9]/.test(charAt(text, end))) end++
      const digits = end - digitsStart
      const next = charAt(text, end)
      // 只保护「值位置 + 纯整数（后面不是小数点 / 指数）」的长数字
      const protectable =
        digits >= minDigits &&
        isValuePosition(previousNonSpace(out)) &&
        next !== '.' &&
        next !== 'e' &&
        next !== 'E'
      if (protectable) {
        literals.push(text.slice(start, end))
        out += `"${BIGINT_PREFIX}${literals.length - 1}__"`
      } else {
        out += text.slice(start, end)
      }
      index = end
      continue
    }
    out += ch
    index++
  }
  return { text: out, literals }
}

/** 把占位字符串还原成原始大整数字面量（引号一起去掉） */
export function restoreBigInts(text: string, literals: string[]): string {
  if (literals.length === 0) return text
  let out = text
  for (let i = 0; i < literals.length; i++) {
    out = out.split(`"${BIGINT_PREFIX}${i}__"`).join(literals[i] ?? '')
  }
  return out
}

/* ------------------------------- 键名排序 ------------------------------- */

/** 递归按键名 A-Z 排序（数组保持原顺序，只处理元素内部） */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sortKeysDeep(item))
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(source).sort()) sorted[key] = sortKeysDeep(source[key])
    return sorted
  }
  return value
}

/* ------------------------------ 格式化管线 ------------------------------ */

/** 把数据里的占位字符串换回原始数字文本（树状视图展示用） */
function restorePlaceholders(value: unknown, literals: string[]): unknown {
  if (literals.length === 0) return value
  if (typeof value === 'string') {
    const match = /^__QZ_BIGINT_(\d+)__$/.exec(value)
    if (!match) return value
    return literals[Number(match[1] ?? '0')] ?? value
  }
  if (Array.isArray(value)) return value.map((item) => restorePlaceholders(item, literals))
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const restored: Record<string, unknown> = {}
    for (const key of Object.keys(source)) restored[key] = restorePlaceholders(source[key], literals)
    return restored
  }
  return value
}

export interface JsonFormatOptions {
  /** 压缩成一行 */
  minify?: boolean
  /** 缩进方式（压缩时忽略） */
  indent?: JsonIndent
  /** 键名递归 A-Z 排序 */
  sortKeys?: boolean
}

export interface JsonFormatResult {
  /** 格式化结果；失败时为空串 */
  output: string
  /** 解析后的数据（供树状视图使用）；失败时为 undefined */
  data: unknown
  /** 错误信息；成功时为空串 */
  error: string
  /** 错误位置；无法从错误信息解析出时为 null */
  errorLocation: JsonErrorLocation | null
  /** 重复键提示（不阻断格式化） */
  duplicates: DuplicateKeyIssue[]
  /** 被保护的大整数个数 */
  bigIntCount: number
}

/**
 * 格式化 / 压缩管线：大整数保护 → 解析 → 排序 → 序列化 → 还原大整数。
 *
 * 解析失败时返回原始报错信息与换算好的行列号，供界面定位。
 */
export function formatJson(text: string, options: JsonFormatOptions = {}): JsonFormatResult {
  const duplicates = detectDuplicateKeys(text)
  const base: JsonFormatResult = {
    output: '',
    data: undefined,
    error: '',
    errorLocation: null,
    duplicates,
    bigIntCount: 0
  }
  if (!text.trim()) return { ...base, error: '请输入 JSON 内容' }

  const guard = protectBigInts(text)
  try {
    const parsed: unknown = JSON.parse(guard.text)
    const data = options.sortKeys ? sortKeysDeep(parsed) : parsed
    const indent = options.minify ? undefined : indentValue(options.indent ?? '2')
    const json = JSON.stringify(data, null, indent) ?? ''
    return {
      ...base,
      output: restoreBigInts(json, guard.literals),
      data: restorePlaceholders(data, guard.literals),
      bigIntCount: guard.literals.length
    }
  } catch (err) {
    // 占位字符串会改变字符偏移，报错位置统一按原始文本重新解析一次
    let message = err instanceof Error ? err.message : String(err)
    try {
      JSON.parse(text)
    } catch (raw) {
      message = raw instanceof Error ? raw.message : String(raw)
    }
    return { ...base, error: message, errorLocation: locateJsonError(message, text) }
  }
}
