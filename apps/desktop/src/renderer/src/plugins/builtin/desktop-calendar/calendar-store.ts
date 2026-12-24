import { ref, watch } from 'vue'

/**
 * 桌面日历 · 共享数据层（插件工具页与桌面挂件窗口两处共用）。
 *
 * 为什么抽成模块：日程/待办存在 localStorage，overlay 窗口与主窗口同源同 session，
 * 双方各持一份本模块实例（各窗口独立的 JS 上下文），靠 window 'storage' 事件
 * 实时互相同步——storage 事件只在「另一个」窗口触发，本窗口自己的写入不会回灌。
 */

/* ------------------------------ 类型 ------------------------------ */

export interface ScheduleItem {
  id: string
  text: string
  /** 可选时间 "HH:mm"；缺省视为全天（旧数据兼容） */
  time?: string
}

/** 日程存储结构：{ 'YYYY-MM-DD': Array<ScheduleItem> } */
export type ScheduleMap = Record<string, ScheduleItem[]>

/** 四象限编号：0 重要且紧急 / 1 重要不紧急 / 2 紧急不重要 / 3 不紧急不重要 */
export type QuadrantKey = 0 | 1 | 2 | 3

/** 看板状态：待办 / 进行中 / 完成 */
export type BoardStatus = 'todo' | 'doing' | 'done'

export interface TodoItem {
  id: string
  text: string
  /** 决定四象限归属 */
  quadrant: QuadrantKey
  /** 看板列（与 quadrant 联动：紧急象限 ↔ 进行中，非紧急 ↔ 待办，完成时移出紧急象限） */
  status: BoardStatus
}

/** 待规划事项：挂件左栏候选清单，拖拽/点选到日历后转为当日日程 */
export interface BacklogItem {
  id: string
  text: string
}

export type ViewKey = 'month' | 'week' | 'quadrant' | 'board'

/* ------------------------------ 常量 ------------------------------ */

/** 日程存储键：结构 { 'YYYY-MM-DD': Array<{ id, text, time? }> } */
export const STORAGE_KEY = 'qizuo:desktop-calendar:schedules'
/** 待办存储键（四象限与看板共用）：结构 Array<{ id, text, quadrant, status }> */
export const TODO_KEY = 'qizuo:desktop-calendar:todos'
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
  { key: 'week', label: '周历' },
  { key: 'quadrant', label: '四象限' },
  { key: 'board', label: '看板' }
]

/** 2×2 四象限布局顺序：左上 0、右上 1、左下 2、右下 3；颜色对应列头 */
export const QUADRANTS: { key: QuadrantKey; title: string; color: string }[] = [
  { key: 0, title: '重要且紧急', color: '#ff3b30' },
  { key: 1, title: '重要不紧急', color: '#ff9f0a' },
  { key: 2, title: '紧急不重要', color: '#0a84ff' },
  { key: 3, title: '不紧急不重要', color: '#8e8e93' }
]

/** 看板列顺序（左 → 右） */
export const BOARD: { key: BoardStatus; title: string }[] = [
  { key: 'todo', title: '待办' },
  { key: 'doing', title: '进行中' },
  { key: 'done', title: '完成' }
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
      items: schedules[key] ?? []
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
      items: schedules[key] ?? []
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
          // time 字段缺省或非法 → undefined（全天），不阻断整条读取
          const t = (entry as { time?: unknown }).time
          const time = typeof t === 'string' && timeToMinutes(t) !== null ? t : undefined
          items.push({ id: (entry as { id: string }).id, text: (entry as { text: string }).text, time })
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

function isBoardStatus(v: unknown): v is BoardStatus {
  return v === 'todo' || v === 'doing' || v === 'done'
}

function isQuadrant(v: unknown): v is QuadrantKey {
  return v === 0 || v === 1 || v === 2 || v === 3
}

/** 读待办：逐条校验 quadrant/status，坏数据丢弃 */
export function loadTodos(): TodoItem[] {
  try {
    const raw = window.localStorage.getItem(TODO_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const items: TodoItem[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue
      const q = (entry as { quadrant?: unknown }).quadrant
      const s = (entry as { status?: unknown }).status
      const text = (entry as { text?: unknown }).text
      const id = (entry as { id?: unknown }).id
      if (typeof id === 'string' && typeof text === 'string' && isQuadrant(q) && isBoardStatus(s)) {
        items.push({ id, text, quadrant: q, status: s })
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
/** 待办（四象限/看板共用同一集合） */
export const todos = ref<TodoItem[]>(loadTodos())
/** 待规划事项（挂件左栏候选清单，插件页同步展示） */
export const backlog = ref<BacklogItem[]>(loadBacklog())

/*
 * 回灌去重：storage 事件只在「另一个」窗口触发，但对面窗口同步后 watcher 又会
 * setItem 一遍相同内容——记录最近一次写入的序列化快照，内容相同就不再广播，
 * 避免两个窗口互相触发、无限乒乓。
 */
let lastSchedules = JSON.stringify(schedules.value)
let lastTodos = JSON.stringify(todos.value)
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
  todos,
  (value) => {
    const raw = JSON.stringify(value)
    if (raw === lastTodos) return
    lastTodos = raw
    try {
      window.localStorage.setItem(TODO_KEY, raw)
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
  if (ev.key === null || ev.key === TODO_KEY) {
    todos.value = loadTodos()
    lastTodos = JSON.stringify(todos.value)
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
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', onStorage)
}

/* ------------------------------ 数据操作 ------------------------------ */

/** 添加日程；文本为空返回 null */
export function addSchedule(key: string, text: string, time?: string): ScheduleItem | null {
  const t = text.trim()
  if (!t) return null
  const item: ScheduleItem = { id: genId(), text: t, ...(time ? { time } : {}) }
  const list = schedules.value[key] ?? []
  schedules.value[key] = [...list, item]
  return item
}

/** 修改日程（文本与时间；time 传 undefined 表示改回全天） */
export function updateSchedule(key: string, id: string, text: string, time?: string): void {
  const list = schedules.value[key]
  if (!list) return
  const t = text.trim()
  schedules.value[key] = list.map((item) =>
    item.id === id ? { ...item, text: t || item.text, ...(time ? { time } : { time: undefined }) } : item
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

/** 添加待办（新待办看板默认落在指定列，四象限归属由 quadrant 决定） */
export function addTodo(text: string, quadrant: QuadrantKey, status: BoardStatus): TodoItem | null {
  const t = text.trim()
  if (!t) return null
  const item: TodoItem = { id: genId(), text: t, quadrant, status }
  todos.value = [...todos.value, item]
  return item
}

/** 修改待办文本 */
export function updateTodo(id: string, text: string): void {
  const t = text.trim()
  if (!t) return
  todos.value = todos.value.map((item) => (item.id === id ? { ...item, text: t } : item))
}

export function removeTodo(id: string): void {
  todos.value = todos.value.filter((t) => t.id !== id)
}

export function setTodoQuadrant(id: string, quadrant: QuadrantKey): void {
  // 联动：象限变化同时落对应看板列（紧急 → 进行中，非紧急 → 待办）
  const status = statusForQuadrant(quadrant)
  todos.value = todos.value.map((t) => (t.id === id ? { ...t, quadrant, status } : t))
}

export function setTodoStatus(id: string, status: BoardStatus): void {
  todos.value = todos.value.map((t) => {
    if (t.id !== id) return t
    // 联动：推到「完成」时移出紧急象限（紧急象限 0/2 → 对应非紧急象限 1/3，保留重要性维度）
    if (status === 'done' && (t.quadrant === 0 || t.quadrant === 2)) {
      return { ...t, status, quadrant: t.quadrant === 0 ? 1 : 3 }
    }
    return { ...t, status }
  })
}

/**
 * 象限 → 看板状态联动映射：紧急象限（0 重要且紧急 / 2 紧急不重要）的事正在做 →「进行中」；
 * 非紧急象限（1 / 3）的事在计划里 →「待办」。
 */
export function statusForQuadrant(q: QuadrantKey): BoardStatus {
  return q === 0 || q === 2 ? 'doing' : 'todo'
}

const QUADRANT_CYCLE: QuadrantKey[] = [0, 1, 2, 3]

/** 四象限视图：按「重要且紧急 → 重要不紧急 → 紧急不重要 → 不紧急不重要」循环换象限 */
export function cycleTodoQuadrant(id: string): void {
  const item = todos.value.find((t) => t.id === id)
  if (!item) return
  const q = QUADRANT_CYCLE[(item.quadrant + 1) % 4] ?? item.quadrant
  if (q === undefined || q === item.quadrant) return
  setTodoQuadrant(id, q)
}

/** 看板视图：← → 在相邻列间移动（首列 ← / 末列 → 无效果） */
export function moveTodoBoard(id: string, dir: 1 | -1): void {
  const item = todos.value.find((t) => t.id === id)
  if (!item) return
  const idx = BOARD.findIndex((b) => b.key === item.status)
  const next = Math.min(Math.max(idx + dir, 0), BOARD.length - 1)
  setTodoStatus(id, BOARD[next]?.key ?? item.status)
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
  if (view.value === 'week') {
    const start = startOfWeek(parseKey(selectedKey.value))
    const end = new Date(start)
    end.setDate(end.getDate() + 6)
    return `第 ${isoWeek(parseKey(selectedKey.value))} 周 · ${start.getMonth() + 1}月${start.getDate()}日 – ${end.getMonth() + 1}月${end.getDate()}日`
  }
  if (view.value === 'quadrant') return '四象限待办'
  return '待办看板'
}
