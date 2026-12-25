import { ref, watch } from 'vue'

/**
 * 桌面日历 · 共享数据层（插件工具页与桌面挂件窗口两处共用）。
 *
 * 为什么抽成模块：日程/待办存在 localStorage，overlay 窗口与主窗口同源同 session，
 * 双方各持一份本模块实例（各窗口独立的 JS 上下文），靠 window 'storage' 事件
 * 实时互相同步——storage 事件只在「另一个」窗口触发，本窗口自己的写入不会回灌。
 */

/* ------------------------------ 类型 ------------------------------ */

/** 日程附件元数据（文件本体经主进程 IPC 落到附件目录，这里只存名字与大小） */
export interface AttachmentMeta {
  name: string
  size: number
}

export interface ScheduleItem {
  id: string
  text: string
  /** 可选开始时间 "HH:mm"；缺省视为全天（旧数据兼容） */
  time?: string
  /** 可选结束时间 "HH:mm"（周历事件条按此拉长；缺省按 1 小时） */
  endTime?: string
  /** 补充说明 */
  desc?: string
  /** 重复规则（缺省 = 不重复）；按 master 所在日期向外展开到各天 */
  repeat?: RepeatKind
  /** 提前提醒分钟数（0 = 不提前）；缺省 5 */
  lead?: number
  /** 重要提醒：开始时弹窗响铃 + 可稍后提醒；普通提醒开始时仅系统通知一次。缺省按重要处理（旧数据兼容） */
  important?: boolean
  /** 附件元数据列表 */
  attachments?: AttachmentMeta[]
  /** 重复展开出来的条目才有：主条目所在日期键（编辑/删除用它定位主条目） */
  originKey?: string
}

/** 重复规则：不重复 / 每天 / 每周 / 每月 / 每年 */
export type RepeatKind = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'

export const REPEAT_OPTIONS: { value: RepeatKind; label: string }[] = [
  { value: 'none', label: '不重复' },
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周' },
  { value: 'monthly', label: '每月' },
  { value: 'yearly', label: '每年' }
]

const REPEAT_KINDS: ReadonlySet<string> = new Set(REPEAT_OPTIONS.map((o) => o.value))

/** 提前提醒默认值（分钟）：与旧行为一致 */
export const DEFAULT_LEAD = 5

/**
 * 判断某条 repeat 主条目（主条目日期 masterKey）是否在 key 这一天出现。
 * - daily：masterKey 之后每天都出现；
 * - weekly/monthly/yearly：对应 周几 / 几号 / 几月几号 相同且不早于 masterKey；
 *   当月/当年没有该日（如 1 月 31 日在 2 月）自然跳过；
 * - none：仅 masterKey 当天。
 */
export function repeatMatches(repeat: RepeatKind, masterKey: string, key: string): boolean {
  if (key < masterKey) return false
  if (repeat === 'daily') return true
  if (repeat === 'none') return key === masterKey
  const m = parseKey(masterKey)
  const k = parseKey(key)
  if (repeat === 'weekly') return k.getDay() === m.getDay()
  if (repeat === 'monthly') return k.getDate() === m.getDate()
  return k.getMonth() === m.getMonth() && k.getDate() === m.getDate()
}

/**
 * 某一天实际展示的日程：当天直存条目 + 所有重复主条目在当天的展开副本。
 * 展开副本带 originKey（主条目所在日期），编辑/删除据此定位主条目（作用于整个系列）。
 */
export function schedulesOn(schedules: ScheduleMap, key: string): ScheduleItem[] {
  const direct = schedules[key]
  const out: ScheduleItem[] = direct ? [...direct] : []
  for (const [masterKey, list] of Object.entries(schedules)) {
    if (masterKey === key) continue
    for (const item of list) {
      if (item.repeat && item.repeat !== 'none' && repeatMatches(item.repeat, masterKey, key)) {
        out.push({ ...item, originKey: masterKey })
      }
    }
  }
  return out
}

/** 日程存储结构：{ 'YYYY-MM-DD': Array<ScheduleItem> } */
export type ScheduleMap = Record<string, ScheduleItem[]>

export type ViewKey = 'month' | 'week'

/** 重要日：生日/纪念日/考试等，月历上以星标条目展示 */
export interface ImportantDay {
  id: string
  text: string
  /** 日期键 YYYY-MM-DD */
  dateKey: string
  /** 计时方式：countup 正数日（已 n 天）/ countdown 倒数日（还有 n 天） */
  mode: 'countup' | 'countdown'
}

/** 待规划事项：挂件左栏候选清单，拖拽/点选到日历后转为当日日程 */
export interface BacklogItem {
  id: string
  text: string
}

/* ------------------------------ 常量 ------------------------------ */

/** 日程存储键：结构 { 'YYYY-MM-DD': Array<{ id, text, time?, endTime? }> } */
export const STORAGE_KEY = 'qizuo:desktop-calendar:schedules'
/** 重要日存储键：结构 Array<{ id, text, dateKey, mode }> */
export const IMPORTANT_KEY = 'qizuo:desktop-calendar:important'
/** 待规划事项存储键：结构 Array<{ id, text }> */
export const BACKLOG_KEY = 'qizuo:desktop-calendar:backlog'
/** 挂件卡片不透明度存储键（0.1–1 的数字字符串） */
export const OPACITY_KEY = 'qizuo:desktop-calendar:opacity'
/** 挂件位置锁定存储键（'1' 锁定 / '0' 可拖动） */
export const LOCK_KEY = 'qizuo:desktop-calendar:locked'

/** 星期表头（周一开始） */
export const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const

/** 月历网格固定 6 行（42 格），保证卡片高度随月份稳定 */
export const GRID_CELLS = 42

/** 月历格内日程条最多展示条数（其余聚合成「+n」） */
export const MAX_CHIPS = 2

/**
 * 日程配色（按当日条目序号循环）。
 * 注意刻意避开四象限四色（红 #ff3b30 / 橙 #ff9f0a / 蓝 #0a84ff / 灰 #8e8e93），
 * 左栏图例里「日程配色」与四象限统计两组色点相邻，撞色会被误读成待办分类。
 */
export const CHIP_COLORS: readonly string[] = ['#00c7be', '#30d158', '#bf5af2', '#5e5ce6', '#ff6b9d']

/** 按序号循环取日程配色（越界兜底为第 0 号青） */
export function chipColor(i: number): string {
  return CHIP_COLORS[i % CHIP_COLORS.length] ?? CHIP_COLORS[0] ?? '#00c7be'
}

export const VIEWS: { key: ViewKey; label: string }[] = [
  { key: 'month', label: '月历' },
  { key: 'week', label: '周历' }
]

/* ------------------------------ 日期工具（纯函数） ------------------------------ */

/** 本地日期键 YYYY-MM-DD（按本地时区，不转 UTC） */
export function dateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 日期键 → 本地 Date（只解析自家 dateKey 产物） */
export function parseKey(key: string): Date {
  const [y = 1970, m = 1, d = 1] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** 生成短随机 id（同一条数据内的唯一性足够） */
export function genId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** 周一开始的本周起点（所在周周一 0 点） */
export function startOfWeek(d: Date): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7))
  return r
}

/** ISO 8601 周数（以含首个周四的那周为第 1 周） */
export function isoWeek(d: Date): number {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 3) // 移到本周周四
  const first = new Date(t.getFullYear(), 0, 4)
  first.setDate(first.getDate() - ((first.getDay() + 6) % 7) + 3)
  return 1 + Math.round((t.getTime() - first.getTime()) / (7 * 24 * 3600 * 1000))
}

/** "HH:mm" → 当日分钟数；非法/缺省返回 null（全天） */
export function timeToMinutes(time?: string): number | null {
  if (!time) return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

export interface CalendarCell {
  /** 本地日期键，也作为网格按钮的 key 与日程存储键 */
  key: string
  day: number
  inMonth: boolean
  isToday: boolean
  items: ScheduleItem[]
}

/** 生成月历 6 行网格（周一开始，前后补齐上月/下月） */
export function buildMonthGrid(year: number, month: number, schedules: ScheduleMap, todayKey: string): CalendarCell[] {
  // 周一开始：getDay() 周日=0 → 偏移 (day+6)%7
  const first = new Date(year, month, 1)
  const lead = (first.getDay() + 6) % 7
  const start = new Date(year, month, 1 - lead)
  const cells: CalendarCell[] = []
  for (let i = 0; i < GRID_CELLS; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    const key = dateKey(d)
    cells.push({
      key,
      day: d.getDate(),
      inMonth: d.getMonth() === month,
      isToday: key === todayKey,
      items: schedulesOn(schedules, key)
    })
  }
  return cells
}

export interface WeekDay {
  key: string
  day: number
  label: string
  isToday: boolean
  items: ScheduleItem[]
}

/** 生成某日期所在周（周一开始）的七天 */
export function buildWeekDays(anchorKey: string, schedules: ScheduleMap, todayKey: string): WeekDay[] {
  const start = startOfWeek(parseKey(anchorKey))
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    const key = dateKey(d)
    return {
      key,
      day: d.getDate(),
      label: WEEK_LABELS[i] ?? '',
      isToday: key === todayKey,
      items: schedulesOn(schedules, key)
    }
  })
}

/* ------------------------------ localStorage 容错读取 ------------------------------ */

/** 读日程：逐条校验，坏数据丢弃；旧数据无 time 字段容错为全天 */
export function loadSchedules(): ScheduleMap {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const map: ScheduleMap = {}
    for (const [key, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue
      const items: ScheduleItem[] = []
      for (const entry of list) {
        if (
          entry &&
          typeof entry === 'object' &&
          typeof (entry as { id?: unknown }).id === 'string' &&
          typeof (entry as { text?: unknown }).text === 'string'
        ) {
          // time/endTime 字段缺省或非法 → undefined（全天），不阻断整条读取
          const t = (entry as { time?: unknown }).time
          const time = typeof t === 'string' && timeToMinutes(t) !== null ? t : undefined
          const te = (entry as { endTime?: unknown }).endTime
          const endTime = typeof te === 'string' && timeToMinutes(te) !== null ? te : undefined
          const id = (entry as { id: string }).id
          // desc/repeat/lead/important/attachments：非法或缺省容错，不阻断整条读取
          const dRaw = (entry as { desc?: unknown }).desc
          const desc = typeof dRaw === 'string' && dRaw.trim() ? dRaw.trim().slice(0, 500) : undefined
          const rRaw = (entry as { repeat?: unknown }).repeat
          const repeat =
            typeof rRaw === 'string' && REPEAT_KINDS.has(rRaw) ? (rRaw as RepeatKind) : undefined
          const lRaw = (entry as { lead?: unknown }).lead
          const lead =
            typeof lRaw === 'number' && Number.isInteger(lRaw) && lRaw >= 0 && lRaw <= 1440 ? lRaw : undefined
          const iRaw = (entry as { important?: unknown }).important
          const important = typeof iRaw === 'boolean' ? iRaw : undefined
          const aRaw = (entry as { attachments?: unknown }).attachments
          const attachments: AttachmentMeta[] | undefined = Array.isArray(aRaw)
            ? aRaw.flatMap((a) =>
                a &&
                typeof a === 'object' &&
                typeof (a as { name?: unknown }).name === 'string' &&
                typeof (a as { size?: unknown }).size === 'number'
                  ? [{ name: (a as { name: string }).name, size: (a as { size: number }).size }]
                  : []
              )
            : undefined
          items.push({
            id,
            text: (entry as { text: string }).text,
            time,
            endTime,
            ...(desc ? { desc } : {}),
            ...(repeat ? { repeat } : {}),
            ...(lead !== undefined ? { lead } : {}),
            ...(important !== undefined ? { important } : {}),
            ...(attachments && attachments.length > 0 ? { attachments } : {})
          })
        }
      }
      map[key] = items
    }
    return map
  } catch {
    // JSON 损坏等情况：宁可丢也不崩，视作空数据
    return {}
  }
}

/* ------------------------------ 重要日 / 待规划事项读取 ------------------------------ */

/** 读重要日：逐条校验 id/text/dateKey/mode，坏数据丢弃 */
export function loadImportantDays(): ImportantDay[] {
  try {
    const raw = window.localStorage.getItem(IMPORTANT_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const items: ImportantDay[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue
      const id = (entry as { id?: unknown }).id
      const text = (entry as { text?: unknown }).text
      const dateKeyRaw = (entry as { dateKey?: unknown }).dateKey
      const mode = (entry as { mode?: unknown }).mode
      if (
        typeof id === 'string' &&
        typeof text === 'string' &&
        typeof dateKeyRaw === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(dateKeyRaw) &&
        (mode === 'countup' || mode === 'countdown')
      ) {
        items.push({ id, text, dateKey: dateKeyRaw, mode })
      }
    }
    return items
  } catch {
    return []
  }
}

/** 读待规划事项：逐条校验 id/text，坏数据丢弃 */
export function loadBacklog(): BacklogItem[] {
  try {
    const raw = window.localStorage.getItem(BACKLOG_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const items: BacklogItem[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue
      const id = (entry as { id?: unknown }).id
      const text = (entry as { text?: unknown }).text
      if (typeof id === 'string' && typeof text === 'string') {
        items.push({ id, text })
      }
    }
    return items
  } catch {
    return []
  }
}

/* ------------------------------ 挂件外观设置（锁定 / 透明度） ------------------------------ */

/** 卡片不透明度下限：再低就看不清内容了 */
export const MIN_CARD_OPACITY = 0.1
/** 卡片默认不透明度（与原 rgba(255,255,255,0.72) 一致） */
export const DEFAULT_CARD_OPACITY = 0.72

function loadOpacity(): number {
  try {
    const raw = window.localStorage.getItem(OPACITY_KEY)
    const v = raw === null ? NaN : Number(raw)
    if (Number.isFinite(v)) return Math.min(1, Math.max(MIN_CARD_OPACITY, v))
  } catch {
    // 存储不可用走默认值
  }
  return DEFAULT_CARD_OPACITY
}

function loadLocked(): boolean {
  try {
    return window.localStorage.getItem(LOCK_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * 挂件卡片不透明度：插件页滑条改这里，挂件窗口实时跟随
 * （storage 事件跨窗口同步）；挂件卡片的 rgba 底色按此值合成。
 */
export const cardOpacity = ref(loadOpacity())
/** 挂件位置锁定：锁定后标题栏拖动失效，防止误拖 */
export const widgetLocked = ref(loadLocked())

let lastOpacity = String(cardOpacity.value)
let lastLocked = widgetLocked.value ? '1' : '0'

watch(cardOpacity, (value) => {
  const raw = String(value)
  if (raw === lastOpacity) return
  lastOpacity = raw
  try {
    window.localStorage.setItem(OPACITY_KEY, raw)
  } catch {
    // 存储不可用静默：当次会话仍生效
  }
})

watch(widgetLocked, (value) => {
  const raw = value ? '1' : '0'
  if (raw === lastLocked) return
  lastLocked = raw
  try {
    window.localStorage.setItem(LOCK_KEY, raw)
  } catch {
    // 存储不可用静默：当次会话仍生效
  }
})

/* ------------------------------ 响应式 store + 跨窗口同步 ------------------------------ */

/** 日程（月历/周历共用），模块级单例：同窗口内多个组件共享同一份数据 */
export const schedules = ref<ScheduleMap>(loadSchedules())
/** 重要日（生日/纪念日等，月历星标展示） */
export const importantDays = ref<ImportantDay[]>(loadImportantDays())
/** 待规划事项（挂件左栏候选清单，插件页同步展示） */
export const backlog = ref<BacklogItem[]>(loadBacklog())

/*
 * 回灌去重：storage 事件只在「另一个」窗口触发，但对面窗口同步后 watcher 又会
 * setItem 一遍相同内容——记录最近一次写入的序列化快照，内容相同就不再广播，
 * 避免两个窗口互相触发、无限乒乓。
 */
let lastSchedules = JSON.stringify(schedules.value)
let lastImportant = JSON.stringify(importantDays.value)
let lastBacklog = JSON.stringify(backlog.value)

watch(
  schedules,
  (value) => {
    const raw = JSON.stringify(value)
    if (raw === lastSchedules) return
    lastSchedules = raw
    try {
      window.localStorage.setItem(STORAGE_KEY, raw)
    } catch {
      // 本地存储不可用时静默：当次会话仍可使用
    }
  },
  { deep: true }
)

watch(
  importantDays,
  (value) => {
    const raw = JSON.stringify(value)
    if (raw === lastImportant) return
    lastImportant = raw
    try {
      window.localStorage.setItem(IMPORTANT_KEY, raw)
    } catch {
      // 本地存储不可用时静默：当次会话仍可使用
    }
  },
  { deep: true }
)

watch(
  backlog,
  (value) => {
    const raw = JSON.stringify(value)
    if (raw === lastBacklog) return
    lastBacklog = raw
    try {
      window.localStorage.setItem(BACKLOG_KEY, raw)
    } catch {
      // 本地存储不可用时静默：当次会话仍可使用
    }
  },
  { deep: true }
)

/**
 * 监听 storage 事件实现插件页 ↔ 挂件跨窗口实时同步。
 * storage 事件只在另一个窗口触发（本窗口自己的写入不触发），收到后直接重读。
 */
function onStorage(ev: StorageEvent): void {
  if (ev.storageArea && ev.storageArea !== window.localStorage) return
  // key 为 null 表示 clear()，全量重读；否则只重读被改的那把
  if (ev.key === null || ev.key === STORAGE_KEY) {
    schedules.value = loadSchedules()
    lastSchedules = JSON.stringify(schedules.value)
  }
  if (ev.key === null || ev.key === IMPORTANT_KEY) {
    importantDays.value = loadImportantDays()
    lastImportant = JSON.stringify(importantDays.value)
  }
  if (ev.key === null || ev.key === BACKLOG_KEY) {
    backlog.value = loadBacklog()
    lastBacklog = JSON.stringify(backlog.value)
  }
  if (ev.key === null || ev.key === OPACITY_KEY) {
    cardOpacity.value = loadOpacity()
    lastOpacity = String(cardOpacity.value)
  }
  if (ev.key === null || ev.key === LOCK_KEY) {
    widgetLocked.value = loadLocked()
    lastLocked = widgetLocked.value ? '1' : '0'
  }
  if (ev.key === null || ev.key === NOTIFIED_KEY) {
    // 并集合并：对面窗口刚打的提醒标记不覆盖本窗口已打的
    for (const sig of loadNotified()) notified.add(sig)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', onStorage)
}

/* ------------------------------ 数据操作 ------------------------------ */

/** 日程扩展字段（说明 / 重复 / 提醒 / 附件），addSchedule / updateSchedule 共用 */
export interface ScheduleExtra {
  desc?: string
  repeat?: RepeatKind
  lead?: number
  important?: boolean
  attachments?: AttachmentMeta[]
}

/** 添加日程；文本为空返回 null（endTime 仅非全天日程有意义） */
export function addSchedule(
  key: string,
  text: string,
  time?: string,
  endTime?: string,
  extra?: ScheduleExtra
): ScheduleItem | null {
  const t = text.trim()
  if (!t) return null
  const item: ScheduleItem = {
    id: genId(),
    text: t,
    ...(time ? { time } : {}),
    ...(time && endTime ? { endTime } : {}),
    ...(extra?.desc ? { desc: extra.desc.trim().slice(0, 500) } : {}),
    ...(extra?.repeat && extra.repeat !== 'none' ? { repeat: extra.repeat } : {}),
    ...(extra?.lead !== undefined ? { lead: extra.lead } : {}),
    ...(extra?.important !== undefined ? { important: extra.important } : {}),
    ...(extra?.attachments && extra.attachments.length > 0 ? { attachments: extra.attachments } : {})
  }
  const list = schedules.value[key] ?? []
  schedules.value[key] = [...list, item]
  return item
}

/** 修改日程（文本、起止时间与扩展字段；time 传 undefined 表示改回全天，扩展字段整体替换） */
export function updateSchedule(
  key: string,
  id: string,
  text: string,
  time?: string,
  endTime?: string,
  extra?: ScheduleExtra
): void {
  const list = schedules.value[key]
  if (!list) return
  const t = text.trim()
  schedules.value[key] = list.map((item) =>
    item.id === id
      ? {
          ...item,
          text: t || item.text,
          ...(time ? { time } : { time: undefined }),
          ...(time && endTime ? { endTime } : { endTime: undefined }),
          desc: extra?.desc?.trim() ? extra.desc.trim().slice(0, 500) : undefined,
          repeat: extra?.repeat && extra.repeat !== 'none' ? extra.repeat : undefined,
          lead: extra?.lead,
          important: extra?.important,
          attachments: extra?.attachments && extra.attachments.length > 0 ? extra.attachments : undefined
        }
      : item
  )
}

/** 只更新附件元数据（保存附件文件成功后回写） */
export function setScheduleAttachments(
  key: string,
  id: string,
  attachments: AttachmentMeta[]
): void {
  const list = schedules.value[key]
  if (!list) return
  schedules.value[key] = list.map((item) =>
    item.id === id
      ? { ...item, attachments: attachments.length > 0 ? attachments : undefined }
      : item
  )
}

/** 删除日程；当天删空后清理空键 */
export function removeSchedule(key: string, id: string): void {
  const list = schedules.value[key]
  if (!list) return
  const next = list.filter((item) => item.id !== id)
  if (next.length === 0) delete schedules.value[key]
  else schedules.value[key] = next
}

/** 添加重要日；文本或日期非法返回 null */
export function addImportantDay(text: string, dateKey: string, mode: ImportantDay['mode']): ImportantDay | null {
  const t = text.trim()
  if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null
  const item: ImportantDay = { id: genId(), text: t, dateKey, mode }
  importantDays.value = [...importantDays.value, item]
  return item
}

/** 删除重要日 */
export function removeImportantDay(id: string): void {
  importantDays.value = importantDays.value.filter((d) => d.id !== id)
}

/** 添加待规划事项；文本为空返回 null */
export function addBacklog(text: string): BacklogItem | null {
  const t = text.trim()
  if (!t) return null
  const item: BacklogItem = { id: genId(), text: t }
  backlog.value = [...backlog.value, item]
  return item
}

/** 删除待规划事项 */
export function removeBacklog(id: string): void {
  backlog.value = backlog.value.filter((item) => item.id !== id)
}

/* ------------------------------ 临近日程提醒 ------------------------------ */

/** 已提醒标记存储键：string[]（元素 `dateKey|id|stage`），胶囊/插件页跨窗口去重 */
export const NOTIFIED_KEY = 'qizuo:desktop-calendar:notified'

export interface UpcomingEvent {
  dateKey: string
  item: ScheduleItem
  /** 开始时刻 */
  at: Date
  /** 距开始的分钟数（≥0） */
  minutesUntil: number
}

/**
 * 找出 withinMinutes 分钟内即将开始的最近一条日程；全天日程（无时间字段）不提醒。
 * 重复日程按 master 展开到今天（在窗口内的出现）参与判定，出现日期作为 dateKey 返回，
 * 保证每次出现各自提醒一次；leadOf 可按条目给出各自的提前提醒上限（分钟）。
 */
export function findUpcoming(
  schedules: ScheduleMap,
  withinMinutes: number,
  now: Date = new Date(),
  leadOf?: (item: ScheduleItem) => number
): UpcomingEvent | null {
  const today = dateKey(now)
  let best: UpcomingEvent | null = null
  for (const [key, list] of Object.entries(schedules)) {
    for (const item of list) {
      const mins = timeToMinutes(item.time)
      if (mins === null) continue
      // 重复日程：主条目必须在今天之前（或就是今天），且今天命中重复规则
      let occurKey = key
      if (item.repeat && item.repeat !== 'none') {
        if (key > today) continue
        if (!repeatMatches(item.repeat, key, today)) continue
        occurKey = today
      }
      const d = parseKey(occurKey)
      const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(mins / 60), mins % 60)
      const diff = (at.getTime() - now.getTime()) / 60_000
      if (diff < 0 || diff > withinMinutes) continue
      if (leadOf && diff > leadOf(item)) continue
      if (!best || at < best.at) best = { dateKey: occurKey, item, at, minutesUntil: diff }
    }
  }
  return best
}

function loadNotified(): Set<string> {
  try {
    const raw = window.localStorage.getItem(NOTIFIED_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}

const notified = loadNotified()

function persistNotified(): void {
  try {
    // 清理两天前的旧标记，防止无限增长（YYYY-MM-DD 字典序即时间序）
    const cutoff = dateKey(new Date(Date.now() - 2 * 86_400_000))
    for (const sig of notified) {
      if ((sig.split('|')[0] ?? '') < cutoff) notified.delete(sig)
    }
    window.localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...notified]))
  } catch {
    // 存储不可用静默：本会话仍不会重复提醒
  }
}

/** 某条日程的某个提醒阶段（'soon' 提前 / 'now' 开始）是否已提醒过 */
export function isNotified(dateKey: string, id: string, stage: string): boolean {
  return notified.has(`${dateKey}|${id}|${stage}`)
}

export function markNotified(dateKey: string, id: string, stage: string): void {
  notified.add(`${dateKey}|${id}|${stage}`)
  persistNotified()
}

/* ------------------------------ 视图导航状态（UI 共享） ------------------------------ */

/*
 * 视图状态也放本模块：插件页左栏迷你月历与主区 CalendarBoard 需要读写同一份
 * 选中日期/年月；挂件窗口有自己的模块实例，互不影响。
 */
const now = new Date()
export const view = ref<ViewKey>('month')
export const selectedKey = ref(dateKey(now))
export const viewYear = ref(now.getFullYear())
export const viewMonth = ref(now.getMonth()) // 0 基

/** 选中某天（迷你月历与月历格子共用），并把月视图导航同步到该月 */
export function selectDate(key: string): void {
  selectedKey.value = key
  const d = parseKey(key)
  viewYear.value = d.getFullYear()
  viewMonth.value = d.getMonth()
}

/** 回到今天（选中日期 + 月视图都回到当前） */
export function goToday(): void {
  const d = new Date()
  selectedKey.value = dateKey(d)
  viewYear.value = d.getFullYear()
  viewMonth.value = d.getMonth()
}

/** 月视图 ‹ ›：切换月份；周视图 ‹ ›：整周平移选中日期 */
export function navPrev(): void {
  if (view.value === 'month') {
    if (viewMonth.value === 0) {
      viewYear.value -= 1
      viewMonth.value = 11
    } else {
      viewMonth.value -= 1
    }
    return
  }
  if (view.value === 'week') shiftSelected(-7)
}

export function navNext(): void {
  if (view.value === 'month') {
    if (viewMonth.value === 11) {
      viewYear.value += 1
      viewMonth.value = 0
    } else {
      viewMonth.value += 1
    }
    return
  }
  if (view.value === 'week') shiftSelected(7)
}

function shiftSelected(days: number): void {
  const d = parseKey(selectedKey.value)
  selectDate(dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)))
}

/** 顶栏标题随视图切换（月历=年月，周历=周区间） */
export function viewHeadTitle(): string {
  if (view.value === 'month') return `${viewYear.value} 年 ${viewMonth.value + 1} 月`
  const start = startOfWeek(parseKey(selectedKey.value))
  const end = new Date(start)
  end.setDate(end.getDate() + 6)
  return `第 ${isoWeek(parseKey(selectedKey.value))} 周 · ${start.getMonth() + 1}月${start.getDate()}日 – ${end.getMonth() + 1}月${end.getDate()}日`
}
