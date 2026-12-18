/**
 * Cron 表达式解析与执行时间推算（纯逻辑，渲染层与 MCP 共用）。
 *
 * 只依赖 `cronstrue`（把表达式翻译成中文描述）；
 * 解析与「下一次执行时间」由本文件自行实现，避免引入 cron-parser + luxon 的体积开销。
 */

import cronstrue from 'cronstrue'
import 'cronstrue/locales/zh_CN.js'

/* ------------------------------- 字段解析 ------------------------------- */

const MONTH_NAMES: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12
}

const DAY_NAMES: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6
}

/** @yearly 等别名 */
const MACRO_ALIASES: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *'
}

export interface ParsedCron {
  /** 秒（6 段表达式才有） */
  seconds: Set<number> | null
  minutes: Set<number>
  hours: Set<number>
  daysOfMonth: Set<number>
  months: Set<number>
  daysOfWeek: Set<number>
  /** 日字段是否被限定（不是 `*`） */
  domRestricted: boolean
  /** 周字段是否被限定（不是 `*`） */
  dowRestricted: boolean
}

export type CronFrequency = 'minute' | 'hour' | 'daily' | 'weekly' | 'monthly'

export interface CronBuilderOptions {
  frequency: CronFrequency
  /** 间隔（每 N 分钟 / 每 N 小时），≥1 */
  interval: number
  /** 分钟（0~59） */
  minute: number
  /** 小时（0~23） */
  hour: number
  /** 星期几（0=周日 … 6=周六） */
  weekdays: number[]
  /** 每月第几天（1~31） */
  dayOfMonth: number
}

export interface CronValidation {
  valid: boolean
  error: string
}

export interface CronPreset {
  label: string
  expr: string
}

/** 常用模板 */
export const CRON_PRESETS: CronPreset[] = [
  { label: '每分钟', expr: '* * * * *' },
  { label: '每 5 分钟', expr: '*/5 * * * *' },
  { label: '每 15 分钟', expr: '*/15 * * * *' },
  { label: '每小时整点', expr: '0 * * * *' },
  { label: '每天 00:00', expr: '0 0 * * *' },
  { label: '每天 09:00', expr: '0 9 * * *' },
  { label: '工作日 09:00', expr: '0 9 * * 1-5' },
  { label: '每周一 09:00', expr: '0 9 * * 1' },
  { label: '每月 1 号 00:00', expr: '0 0 1 * *' },
  { label: '每 30 分钟', expr: '*/30 * * * *' }
]

/** 把月份 / 星期英文名替换成数字 */
function normalizeNames(expression: string): string {
  return expression.replace(/[A-Za-z]{3}/g, (word) => {
    const upper = word.toUpperCase()
    if (upper in MONTH_NAMES) return String(MONTH_NAMES[upper])
    if (upper in DAY_NAMES) return String(DAY_NAMES[upper])
    return word
  })
}

/** 解析单个字段；不合法返回 null */
function parseField(field: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>()
  for (const raw of field.split(',')) {
    const part = raw.trim()
    if (!part) return null
    const slash = part.indexOf('/')
    const rangeText = slash >= 0 ? part.slice(0, slash) : part
    let step = 1
    if (slash >= 0) {
      step = Number(part.slice(slash + 1))
      if (!Number.isInteger(step) || step < 1) return null
    }
    let start: number
    let end: number
    if (rangeText === '*' || rangeText === '?') {
      start = min
      end = max
    } else if (rangeText.includes('-')) {
      const seg = rangeText.split('-')
      if (seg.length !== 2) return null
      start = Number(seg[0])
      end = Number(seg[1])
    } else {
      start = Number(rangeText)
      end = slash >= 0 ? max : start
    }
    if (!Number.isInteger(start) || !Number.isInteger(end)) return null
    if (start < min || end > max || start > end) return null
    for (let v = start; v <= end; v += step) out.add(v)
  }
  return out.size > 0 ? out : null
}

/** 解析 Cron 表达式；不合法返回 null */
export function parseCronExpression(expression: string): ParsedCron | null {
  const raw = expression.trim()
  if (!raw) return null
  const alias = MACRO_ALIASES[raw.toLowerCase()]
  const normalized = normalizeNames(alias ?? raw)
  const parts = normalized.split(/\s+/)
  if (parts.length !== 5 && parts.length !== 6) return null

  const hasSeconds = parts.length === 6
  const seconds = hasSeconds ? parseField(parts[0] ?? '', 0, 59) : null
  const minutes = parseField(parts[hasSeconds ? 1 : 0] ?? '', 0, 59)
  const hours = parseField(parts[hasSeconds ? 2 : 1] ?? '', 0, 23)
  const daysOfMonth = parseField(parts[hasSeconds ? 3 : 2] ?? '', 1, 31)
  const months = parseField(parts[hasSeconds ? 4 : 3] ?? '', 1, 12)
  const dowRaw = parseField(parts[hasSeconds ? 5 : 4] ?? '', 0, 7)
  if (!minutes || !hours || !daysOfMonth || !months || !dowRaw) return null
  if (hasSeconds && !seconds) return null

  const daysOfWeek = new Set<number>()
  for (const d of dowRaw) daysOfWeek.add(d === 7 ? 0 : d)

  const domField = parts[hasSeconds ? 3 : 2] ?? '*'
  const dowField = parts[hasSeconds ? 5 : 4] ?? '*'

  return {
    seconds,
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    domRestricted: domField !== '*' && domField !== '?',
    dowRestricted: dowField !== '*' && dowField !== '?'
  }
}

/* ------------------------------ 构建与校验 ------------------------------ */

/** 按构建器选项拼出标准 5 段表达式（分 时 日 月 周） */
export function buildCronExpression(options: CronBuilderOptions): string {
  const interval = Math.max(1, Math.floor(options.interval))
  const minute = clamp(options.minute, 0, 59)
  const hour = clamp(options.hour, 0, 23)
  const dayOfMonth = clamp(options.dayOfMonth, 1, 31)
  const days = options.weekdays.filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b)

  switch (options.frequency) {
    case 'minute':
      return `*/${interval} * * * *`
    case 'hour':
      return `${minute} */${interval} * * *`
    case 'daily':
      return `${minute} ${hour} * * *`
    case 'weekly':
      return `${minute} ${hour} * * ${days.length > 0 ? days.join(',') : '1'}`
    case 'monthly':
      return `${minute} ${hour} ${dayOfMonth} * *`
  }
}

/** 校验表达式是否合法 */
export function validateCron(expression: string): CronValidation {
  const expr = expression.trim()
  if (!expr) return { valid: false, error: '表达式不能为空' }
  const fields = expr.split(/\s+/)
  if (fields.length !== 5 && fields.length !== 6) {
    return { valid: false, error: `需要 5 段（分 时 日 月 周）或 6 段（含秒），当前是 ${fields.length} 段` }
  }
  if (!parseCronExpression(expr)) {
    return { valid: false, error: '表达式语法不合法（字段超出范围或格式错误）' }
  }
  return { valid: true, error: '' }
}

/** 生成中文描述；解析失败时返回空串 */
export function describeCron(expression: string): string {
  try {
    return cronstrue.toString(expression.trim(), {
      locale: 'zh_CN',
      throwExceptionOnParseError: true
    })
  } catch {
    return ''
  }
}

/* --------------------------- 下一次执行时间推算 --------------------------- */

/** 集合中严格大于 value 的最小元素 */
function nextGreater(set: Set<number>, value: number): number | null {
  let best: number | null = null
  for (const v of set) {
    if (v > value && (best === null || v < best)) best = v
  }
  return best
}

/** 日 / 周匹配（两者都被限定时按 Vixie cron 取「或」） */
function dayMatches(date: Date, f: ParsedCron): boolean {
  const domOk = f.daysOfMonth.has(date.getDate())
  const dowOk = f.daysOfWeek.has(date.getDay())
  if (f.domRestricted && f.dowRestricted) return domOk || dowOk
  if (f.domRestricted) return domOk
  if (f.dowRestricted) return dowOk
  return true
}

function jumpToNextMonth(cur: Date): void {
  cur.setMonth(cur.getMonth() + 1, 1)
  cur.setHours(0, 0, 0, 0)
}

function jumpToNextDay(cur: Date): void {
  cur.setDate(cur.getDate() + 1)
  cur.setHours(0, 0, 0, 0)
}

function jumpToNextHour(cur: Date, f: ParsedCron): void {
  const next = nextGreater(f.hours, cur.getHours())
  if (next !== null) {
    cur.setHours(next, 0, 0, 0)
    return
  }
  jumpToNextDay(cur)
}

function jumpToNextMinute(cur: Date, f: ParsedCron): void {
  const next = nextGreater(f.minutes, cur.getMinutes())
  if (next !== null) {
    cur.setMinutes(next, 0, 0)
    return
  }
  cur.setHours(cur.getHours() + 1, 0, 0, 0)
}

function jumpToNextSecond(cur: Date, f: ParsedCron): void {
  const next = f.seconds ? nextGreater(f.seconds, cur.getSeconds()) : null
  if (next !== null) {
    cur.setSeconds(next, 0)
    return
  }
  cur.setMinutes(cur.getMinutes() + 1, 0, 0)
}

/**
 * 推算接下来 n 次执行时间。
 * 表达式非法时返回空数组。
 */
export function nextCronDates(expression: string, n = 5, from: Date = new Date()): Date[] {
  const f = parseCronExpression(expression)
  if (!f) return []
  const hasSeconds = f.seconds !== null
  const out: Date[] = []
  const cur = new Date(from.getTime())
  cur.setMilliseconds(0)
  if (hasSeconds) cur.setSeconds(cur.getSeconds() + 1)
  else {
    cur.setSeconds(0, 0)
    cur.setMinutes(cur.getMinutes() + 1)
  }

  let guard = 0
  const limit = 200000
  while (out.length < Math.max(1, n) && guard < limit) {
    guard++
    if (!f.months.has(cur.getMonth() + 1)) {
      jumpToNextMonth(cur)
      continue
    }
    if (!dayMatches(cur, f)) {
      jumpToNextDay(cur)
      continue
    }
    if (!f.hours.has(cur.getHours())) {
      jumpToNextHour(cur, f)
      continue
    }
    if (!f.minutes.has(cur.getMinutes())) {
      jumpToNextMinute(cur, f)
      continue
    }
    if (hasSeconds && f.seconds && !f.seconds.has(cur.getSeconds())) {
      jumpToNextSecond(cur, f)
      continue
    }
    out.push(new Date(cur.getTime()))
    if (hasSeconds) cur.setSeconds(cur.getSeconds() + 1)
    else cur.setMinutes(cur.getMinutes() + 1)
  }
  return out
}

/** 推算接下来 n 次执行时间（本地时间字符串） */
export function nextRuns(expression: string, n = 5, from: Date = new Date()): string[] {
  return nextCronDates(expression, n, from).map(formatLocalTime)
}

/** 把 Date 格式化成 `YYYY-MM-DD HH:mm:ss`（本地时区） */
export function formatLocalTime(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.floor(value)))
}
