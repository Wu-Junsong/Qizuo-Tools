<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  AddOutline,
  ChevronBackOutline,
  ChevronForwardOutline,
  CreateOutline,
  FolderOpenOutline,
  LockClosedOutline,
  LockOpenOutline,
  NButton,
  NIcon,
  NInput,
  NModal,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NSwitch,
  NTabPane,
  NTabs,
  TrashOutline
} from '@qizuo/ui'
import {
  DEFAULT_LEAD,
  MAX_CHIPS,
  REPEAT_OPTIONS,
  VIEWS,
  WEEK_LABELS,
  addImportantDay,
  addSchedule,
  backlog,
  buildMonthGrid,
  buildWeekDays,
  chipColor,
  dateKey,
  importantDays,
  navNext,
  navPrev,
  parseKey,
  removeBacklog,
  removeImportantDay,
  removeSchedule,
  schedules,
  schedulesOn,
  selectDate,
  selectedKey,
  setScheduleAttachments,
  timeToMinutes,
  updateSchedule,
  view,
  viewHeadTitle,
  viewMonth,
  viewYear,
  goToday,
  widgetLocked,
  type AttachmentMeta,
  type ImportantDay,
  type RepeatKind,
  type ScheduleExtra,
  type ScheduleItem
} from './calendar-store'
import { lunarText } from '@shared/toolkit/lunar'

/**
 * 桌面日历 · 四视图共享组件（月历 / 周历 / 四象限 / 看板）。
 *
 * 两处复用：
 * - 插件工具页完整态（compact=false）：顶栏 = 视图标题+年月 / 分段切换 / ‹ 今天 › 导航；
 * - 桌面挂件紧凑态（compact=true）：顶栏 = 拖动手柄+‹ › 导航+关闭按钮，视图 tab 在下一行，
 *   字号间距整体小一档，配色改为半透明白以融入毛玻璃卡片。
 *
 * 对外事件：
 * - header-mousedown：挂件拖动用（透明窗体 -webkit-app-region 失效，父层接 CALENDAR_MOVE 手动拖动）；
 *   父层需自行检查 widgetLocked（锁定后拖动失效）。
 *
 * 数据与视图状态都在 calendar-store 模块级单例里，增删改直接调 store 函数，
 * localStorage watch + storage 事件自动完成持久化与跨窗口同步。
 */

const props = defineProps<{ compact?: boolean }>()

const emit = defineEmits<{
  'header-mousedown': [ev: MouseEvent]
}>()

/* ------------------------------ 顶栏 ------------------------------ */

const viewLabel = computed(() => VIEWS.find((v) => v.key === view.value)?.label ?? '')
const headTitle = computed(() => viewHeadTitle())
/** 月历/周历显示 ‹ › 导航，四象限/看板没有时间维度 */
const showNav = computed(() => view.value === 'month' || view.value === 'week')

/** 挂件拖动手柄：整个标题栏按住即可拖（按钮区域已 stop） */
function onHeadDown(ev: MouseEvent): void {
  if (ev.button !== 0) return
  emit('header-mousedown', ev)
}

/* ------------------------------ 月历视图 ------------------------------ */

/** 月历 42 格（附农历，参考图风格：阳历数字 + 农历并排） */
const cells = computed(() =>
  buildMonthGrid(viewYear.value, viewMonth.value, schedules.value, todayKey.value).map((cell) => ({
    ...cell,
    lunar: lunarText(parseKey(cell.key))
  }))
)

/* ------------------------------ 待规划事项拖放 ------------------------------ */

/** 当前悬停可接收拖放的日期格（高亮提示）；空串 = 无 */
const dropKey = ref('')

/** 拖放落到某日格：按 dataTransfer 里的 id 找回待规划条目，转为当日日程并从候选清单移除 */
function onCellDrop(ev: DragEvent, key: string): void {
  dropKey.value = ''
  const id = ev.dataTransfer?.getData('application/x-qz-backlog') ?? ''
  if (!id) return
  const item = backlog.value.find((b) => b.id === id)
  if (!item) return
  addSchedule(key, item.text)
  removeBacklog(id)
}

/* ------------------------------ 周历视图 ------------------------------ */

/** 本周七天（附农历，列头展示 阳历 + 农历） */
const weekDays = computed(() =>
  buildWeekDays(selectedKey.value, schedules.value, todayKey.value).map((col) => ({
    ...col,
    lunar: lunarText(parseKey(col.key))
  }))
)

/** 周历时间窗：6:00 – 24:00（18 小时行），无时间日程放「全天」区 */
const HOUR_START = 6
const HOUR_END = 23
const HOUR_COUNT = HOUR_END - HOUR_START + 1

/** 每小时行高：挂件紧凑态 30px，插件页完整态 44px（JS 定位事件块需要具体 px） */
const hourH = computed(() => (props.compact ? 30 : 44))
const canvasHeight = computed(() => `${hourH.value * HOUR_COUNT}px`)
const canvasStyle = computed(() => ({ height: canvasHeight.value, '--cb-hh-px': `${hourH.value}px` }))

/** 事件块默认时长 1 小时（数据模型只有开始时间） */
const EVENT_MINUTES = 60

interface LaidEvent {
  item: ScheduleItem
  /** 距 6:00 的偏移 px */
  top: number
  height: number
  left: number
  width: number
  color: string
}

/**
 * 单日事件布局：按开始时间排序 + 贪心车道分配，
 * 时间重叠的事件并排展示（各占一车道），互不遮挡。
 * 时长：有 endTime 按起止算（最少 15 分钟），否则默认 1 小时。
 */
function dayEvents(items: ScheduleItem[]): LaidEvent[] {
  const timed = items
    .filter((it) => timeToMinutes(it.time) !== null)
    .sort((a, b) => (timeToMinutes(a.time) ?? 0) - (timeToMinutes(b.time) ?? 0))
  const laneEnds: number[] = []
  const raw: { item: ScheduleItem; lane: number; start: number; end: number }[] = []
  for (const item of timed) {
    const start = timeToMinutes(item.time) ?? 0
    const end = Math.max(timeToMinutes(item.endTime) ?? start + EVENT_MINUTES, start + 15)
    let lane = laneEnds.findIndex((end0) => end0 <= start)
    if (lane === -1) {
      laneEnds.push(end)
      lane = laneEnds.length - 1
    } else {
      laneEnds[lane] = end
    }
    raw.push({ item, lane, start, end })
  }
  const laneCount = Math.max(laneEnds.length, 1)
  return raw.map(({ item, lane, start, end }, i) => ({
    item,
    top: ((start - HOUR_START * 60) / 60) * hourH.value,
    height: Math.max(((end - start) / 60) * hourH.value - 2, 16),
    left: (lane / laneCount) * 100,
    width: (1 / laneCount) * 100,
    color: chipColor(i)
  }))
}

/** 全天区（无时间字段视为全天，旧数据兼容） */
function allDayOf(items: ScheduleItem[]): ScheduleItem[] {
  return items.filter((it) => timeToMinutes(it.time) === null)
}

/** 「当前时刻」红色线：每 30 秒刷新（跨天同时刷新 todayKey） */
const todayKey = ref(dayKeyOf(new Date()))
const nowMinutes = ref(currentMinutes())

function dayKeyOf(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function currentMinutes(): number {
  const d = new Date()
  return d.getHours() * 60 + d.getMinutes()
}

let nowTimer: number | null = null
onMounted(() => {
  nowTimer = window.setInterval(() => {
    todayKey.value = dayKeyOf(new Date())
    nowMinutes.value = currentMinutes()
  }, 30_000)
})
onBeforeUnmount(() => {
  if (nowTimer !== null) window.clearInterval(nowTimer)
})

/** 红线只在「今天在本周内」且时刻落在 6:00–24:00 时显示 */
const nowTop = computed(() => ((nowMinutes.value - HOUR_START * 60) / 60) * hourH.value)
const nowVisible = computed(() => {
  if (!weekDays.value.some((d) => d.isToday)) return false
  return nowMinutes.value >= HOUR_START * 60 && nowMinutes.value <= (HOUR_START + HOUR_COUNT) * 60
})

/** 周历空格点击：按点击位置换算所在小时，打开弹窗并预填时间 */
function onSlotClick(col: { key: string }, ev: MouseEvent): void {
  const target = ev.currentTarget
  if (!(target instanceof HTMLElement)) return
  const y = ev.clientY - target.getBoundingClientRect().top
  const hour = Math.min(Math.max(HOUR_START + Math.floor(y / hourH.value), HOUR_START), HOUR_END)
  openAdd(col.key, `${String(hour).padStart(2, '0')}:00`)
}

/* ------------------------------ 当日日程（月历底部清单） ------------------------------ */

const WD_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

/** 当日日程（含重复日程在本日的展开副本，副本带 originKey 指向主条目） */
const dayItems = computed<ScheduleItem[]>(() => schedulesOn(schedules.value, selectedKey.value))

/** 删除条目：重复展开副本按 originKey 定位主条目（删整个系列），普通条目就地删 */
function removeAt(item: ScheduleItem, key: string): void {
  removeSchedule(item.originKey ?? key, item.id)
}

const dateLabel = computed(() => {
  const d = parseKey(selectedKey.value)
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WD_FULL[d.getDay()]}`
})

/* ------------------------------ 添加/编辑弹窗（日程 / 重要日） ------------------------------ */

const showDialog = ref(false)
const dialogTab = ref<string>('schedule')
const dialogTitle = computed(() =>
  dialogTab.value === 'schedule' ? (editingId.value ? '编辑日程' : '新建日程') : '添加重要日'
)

/** "HH:mm" 加 1 小时（弹窗默认结束时间） */
function addHour(time: string): string {
  const m = (timeToMinutes(time) ?? 9 * 60) + 60
  const h = Math.floor((m % 1440) / 60)
  return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

// —— 日程表单 ——
const fText = ref('')
const fAllDay = ref(true)
const fDate = ref(selectedKey.value)
const fEndDate = ref(selectedKey.value)
const fTime = ref('09:00')
const fEndTime = ref('10:00')
const fDesc = ref('')
const fRepeat = ref<RepeatKind>('none')
const fLead = ref<number>(DEFAULT_LEAD)
const fImportant = ref(true)
const editingId = ref<string | null>(null)
/** 编辑条目的主条目所在日期（重复展开项用它定位 master；普通条目=所在日期） */
const editingOrigin = ref('')
/** 本轮新选的待上传附件（保存日程时经主进程 IPC 落盘） */
const fFiles = ref<File[]>([])
/** 已保存附件元数据（编辑态回显；文件本体在主进程附件目录） */
const savedFiles = ref<AttachmentMeta[]>([])
const fileInput = ref<HTMLInputElement | null>(null)

// 结束时间跟随开始时间：改开始后若结束早于/等于开始，自动顺延 1 小时
// （否则结束早于开始会把响铃窗口压到 1 分钟，周历事件条也是负时长）
watch(fTime, (t) => {
  const end = timeToMinutes(fEndTime.value)
  const start = timeToMinutes(t)
  if (start !== null && end !== null && end <= start) fEndTime.value = addHour(t)
})

/** 单个附件上限（与主进程 20MB 校验一致，超限不上传） */
const MAX_UPLOAD = 20 * 1024 * 1024

const LEAD_OPTIONS = [
  { value: 0, label: '不提前' },
  { value: 5, label: '提前 5 分钟' },
  { value: 10, label: '提前 10 分钟' },
  { value: 15, label: '提前 15 分钟' },
  { value: 30, label: '提前 30 分钟' }
]

function fmtSize(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

function openAdd(dayKey?: string, time?: string): void {
  editingId.value = null
  editingOrigin.value = ''
  dialogTab.value = 'schedule'
  fText.value = ''
  fDesc.value = ''
  fRepeat.value = 'none'
  fLead.value = DEFAULT_LEAD
  fImportant.value = true
  fFiles.value = []
  savedFiles.value = []
  fAllDay.value = !time
  fDate.value = dayKey ?? selectedKey.value
  fEndDate.value = fDate.value
  fTime.value = time ?? '09:00'
  fEndTime.value = addHour(fTime.value)
  showDialog.value = true
}

function openEdit(item: ScheduleItem, dayKey: string): void {
  // 重复展开项的 originKey 指向主条目：编辑/删除都作用于整个系列
  const origin = item.originKey ?? dayKey
  if (origin !== selectedKey.value) selectDate(origin)
  editingId.value = item.id
  editingOrigin.value = origin
  dialogTab.value = 'schedule'
  fText.value = item.text
  fDesc.value = item.desc ?? ''
  fRepeat.value = item.repeat ?? 'none'
  fLead.value = item.lead ?? DEFAULT_LEAD
  fImportant.value = item.important !== false
  fFiles.value = []
  savedFiles.value = item.attachments ? [...item.attachments] : []
  fAllDay.value = !item.time
  fDate.value = origin
  fEndDate.value = origin
  fTime.value = item.time ?? '09:00'
  fEndTime.value = item.endTime ?? addHour(item.time ?? '09:00')
  showDialog.value = true
}

function pickFiles(): void {
  fileInput.value?.click()
}

function onFilesPicked(ev: Event): void {
  const input = ev.target as HTMLInputElement
  fFiles.value = [...fFiles.value, ...Array.from(input.files ?? [])]
  input.value = ''
}

/** 把待上传附件经 IPC 写入主进程附件目录，并把元数据回写到日程条目 */
async function uploadFiles(key: string, itemId: string, existing: AttachmentMeta[]): Promise<void> {
  if (fFiles.value.length === 0) return
  const saved = [...existing]
  for (const f of fFiles.value) {
    if (f.size > MAX_UPLOAD) continue
    const data = new Uint8Array(await f.arrayBuffer())
    const res = await window.qizuo?.calendar.attachment.save(itemId, f.name, data)
    if (res && res.code === 'OK' && !saved.some((a) => a.name === f.name)) {
      saved.push({ name: f.name, size: f.size })
    }
  }
  setScheduleAttachments(key, itemId, saved)
  fFiles.value = []
}

async function openAttachment(name: string): Promise<void> {
  if (!editingId.value) return
  void window.qizuo?.calendar.attachment.open(editingId.value, name)
}

/** 删除已保存附件：删文件（best-effort）+ 更新条目元数据 */
async function removeAttachment(name: string): Promise<void> {
  if (!editingId.value || !editingOrigin.value) return
  await window.qizuo?.calendar.attachment.remove(editingId.value, name)
  const next = savedFiles.value.filter((a) => a.name !== name)
  savedFiles.value = next
  setScheduleAttachments(editingOrigin.value, editingId.value, next)
}

async function submitSchedule(): Promise<void> {
  const time = fAllDay.value ? undefined : fTime.value || undefined
  const endTime = !fAllDay.value && fTime.value ? fEndTime.value || undefined : undefined
  const extra: ScheduleExtra = {
    desc: fDesc.value.trim() || undefined,
    repeat: fRepeat.value,
    lead: fAllDay.value ? undefined : fLead.value,
    important: fImportant.value
  }
  if (editingId.value) {
    updateSchedule(editingOrigin.value, editingId.value, fText.value, time, endTime, extra)
    await uploadFiles(editingOrigin.value, editingId.value, savedFiles.value)
    showDialog.value = false
    return
  }
  if (fRepeat.value !== 'none') {
    // 重复日程只建一条主条目，由数据层按规则展开到各天
    const item = addSchedule(fDate.value, fText.value, time, endTime, extra)
    if (item) await uploadFiles(fDate.value, item.id, [])
  } else {
    // 跨天范围：起止之间每天各建一条（结束早于开始按当天算）
    const start = parseKey(fDate.value)
    const end = parseKey(fEndDate.value < fDate.value ? fDate.value : fEndDate.value)
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const key = dateKey(d)
      const item = addSchedule(key, fText.value, time, endTime, extra)
      if (item) await uploadFiles(key, item.id, [])
    }
  }
  selectDate(fDate.value)
  showDialog.value = false
}

function removeAndClose(): void {
  if (editingId.value && editingOrigin.value) removeSchedule(editingOrigin.value, editingId.value)
  editingId.value = null
  showDialog.value = false
}

// —— 重要日表单 ——
const fImpText = ref('')
const fImpDate = ref(selectedKey.value)
const fImpMode = ref<ImportantDay['mode']>('countdown')

// 切到重要日 tab 时带上日程 tab 已选的日期（新建态），避免日期跳回当前选中日
watch(dialogTab, (tab) => {
  if (tab === 'important' && !editingId.value) fImpDate.value = fDate.value
})

function submitImportant(): void {
  if (addImportantDay(fImpText.value, fImpDate.value, fImpMode.value)) {
    fImpText.value = ''
    selectDate(fImpDate.value)
    showDialog.value = false
  }
}

/* ------------------------------ 重要日（月历星标条目） ------------------------------ */

/** 月历格上的重要日：dateKey → 条目 */
const impMap = computed(() => {
  const map = new Map<string, ImportantDay[]>()
  for (const d of importantDays.value) {
    const list = map.get(d.dateKey) ?? []
    list.push(d)
    map.set(d.dateKey, list)
  }
  return map
})

/** 重要日提示：相对今天的天数（正数日「已 n 天」/ 倒数日「还有 n 天」） */
function impTip(d: ImportantDay): string {
  const days = Math.round((parseKey(d.dateKey).getTime() - parseKey(dateKey(new Date())).getTime()) / 86_400_000)
  const name = `${d.text}（${d.dateKey.slice(5).replace('-', '/')}）`
  if (d.mode === 'countdown') {
    if (days === 0) return `${name} · 就是今天`
    return days > 0 ? `${name} · 还有 ${days} 天` : `${name} · 已过 ${-days} 天`
  }
  return days <= 0 ? `${name} · 已 ${-days} 天` : `${name} · ${days} 天后开始`
}
</script>

<template>
  <div class="cboard" :class="{ 'cboard--compact': compact }">
    <!-- ============ 紧凑态顶栏（挂件）：拖动手柄 + ‹ › 导航 + 关闭 ============ -->
    <template v-if="compact">
      <header class="cb-head" @mousedown="onHeadDown">
        <button v-if="showNav" class="cb-head__nav" type="button" aria-label="上一页" @mousedown.stop @click.stop="navPrev">
          <n-icon :size="16" :component="ChevronBackOutline" />
        </button>
        <span v-else class="cb-head__nav cb-head__nav--ghost" />
        <span class="cb-head__title">{{ headTitle }}</span>
        <button v-if="showNav" class="cb-head__nav" type="button" aria-label="下一页" @mousedown.stop @click.stop="navNext">
          <n-icon :size="16" :component="ChevronForwardOutline" />
        </button>
        <span v-else class="cb-head__nav cb-head__nav--ghost" />
        <!-- 位置锁定按钮：锁定后标题栏拖动失效（防误拖），替代原关闭按钮 -->
        <button
          class="cb-head__lock"
          :class="{ 'cb-head__lock--on': widgetLocked }"
          type="button"
          :aria-label="widgetLocked ? '解锁位置（允许拖动）' : '锁定位置（禁止拖动）'"
          :title="widgetLocked ? '解锁位置（允许拖动）' : '锁定位置'"
          @mousedown.stop
          @click.stop="widgetLocked = !widgetLocked"
        >
          <n-icon :size="14" :component="widgetLocked ? LockClosedOutline : LockOpenOutline" />
        </button>
      </header>
      <div class="cb-tabs" @mousedown.stop>
        <button
          v-for="v in VIEWS"
          :key="v.key"
          type="button"
          class="cb-tabs__item"
          :class="{ 'cb-tabs__item--active': view === v.key }"
          @click="view = v.key"
        >
          {{ v.label }}
        </button>
      </div>
    </template>

    <!-- ============ 完整态顶栏（插件页）：视图标题 / 分段切换 / ‹ 今天 › ============ -->
    <header v-else class="cb-head-full">
      <div class="cb-head-full__left">
        <span class="cb-head-full__view">{{ viewLabel }}</span>
        <span class="cb-head-full__title">{{ headTitle }}</span>
      </div>
      <div class="cb-tabs cb-tabs--full">
        <button
          v-for="v in VIEWS"
          :key="v.key"
          type="button"
          class="cb-tabs__item"
          :class="{ 'cb-tabs__item--active': view === v.key }"
          @click="view = v.key"
        >
          {{ v.label }}
        </button>
      </div>
      <div class="cb-head-full__nav">
        <button class="cb-head__nav" type="button" aria-label="上一页" @click="navPrev">
          <n-icon :size="16" :component="ChevronBackOutline" />
        </button>
        <button class="cb-head-full__today" type="button" @click="goToday">今天</button>
        <button class="cb-head__nav" type="button" aria-label="下一页" @click="navNext">
          <n-icon :size="16" :component="ChevronForwardOutline" />
        </button>
      </div>
    </header>

    <!-- ============ 月历视图 ============ -->
    <template v-if="view === 'month'">
      <div class="cb-mo__week">
        <span v-for="w in WEEK_LABELS" :key="w" class="cb-mo__week-item">{{ w }}</span>
      </div>
      <div class="cb-mo__grid">
        <button
          v-for="cell in cells"
          :key="cell.key"
          type="button"
          class="cb-mo__day"
          :class="{
            'cb-mo__day--dim': !cell.inMonth,
            'cb-mo__day--today': cell.isToday,
            'cb-mo__day--selected': cell.key === selectedKey,
            'cb-mo__day--drop': dropKey === cell.key
          }"
          @click="selectDate(cell.key)"
          @dragover.prevent="dropKey = cell.key"
          @dragleave="dropKey = dropKey === cell.key ? '' : dropKey"
          @drop.prevent="onCellDrop($event, cell.key)"
        >
          <span class="cb-mo__day-row">
            <span class="cb-mo__day-num">{{ cell.day }}</span>
            <span class="cb-mo__day-lunar">{{ cell.lunar }}</span>
          </span>
          <span
            v-for="(item, i) in cell.items.slice(0, MAX_CHIPS)"
            :key="item.id"
            class="cb-mo__chip"
            :style="{ borderColor: chipColor(i) }"
            :title="`${item.time ? `${item.time} ` : ''}${item.text}${item.desc ? ` — ${item.desc}` : ''}${item.repeat && item.repeat !== 'none' ? '（重复）' : ''}`"
          >
            <span v-if="item.time" class="cb-mo__chip-time">{{ item.time }}</span>
            {{ item.text }}
          </span>
          <span v-if="cell.items.length > MAX_CHIPS" class="cb-mo__more">+{{ cell.items.length - MAX_CHIPS }}</span>
          <span
            v-for="d in impMap.get(cell.key) ?? []"
            :key="d.id"
            class="cb-mo__chip cb-mo__chip--imp"
            :title="impTip(d)"
          >
            ★ {{ d.text }}
          </span>
        </button>
      </div>
      <!-- 当日日程清单 + 添加按钮 -->
      <div class="cb-ed">
        <div class="cb-ed__head">
          <span class="cb-ed__date">{{ dateLabel }}</span>
          <span class="cb-ed__count">{{ dayItems.length > 0 ? `${dayItems.length} 条日程` : '无日程' }}</span>
        </div>
        <div class="cb-ed__list">
          <span v-for="item in dayItems" :key="item.id" class="cb-ed__pill">
            <span v-if="item.time" class="cb-ed__pill-time">
              {{ item.time }}<template v-if="item.endTime"> – {{ item.endTime }}</template>
            </span>
            <span class="cb-ed__pill-text" :title="item.desc ? `${item.text} — ${item.desc}` : item.text">{{ item.text }}</span>
            <button class="cb-iconbtn" type="button" aria-label="编辑日程" @click="openEdit(item, selectedKey)">
              <n-icon :size="12" :component="CreateOutline" />
            </button>
            <button class="cb-iconbtn" type="button" aria-label="删除日程" @click="removeAt(item, selectedKey)">
              <n-icon :size="12" :component="TrashOutline" />
            </button>
          </span>
          <span v-if="dayItems.length === 0" class="cb-ed__empty">这一天还没有日程</span>
        </div>
        <div class="cb-ed__form">
          <n-button size="small" type="primary" @click="openAdd()">
            <n-icon :size="13" :component="AddOutline" />
            添加 日程 / 重要日
          </n-button>
        </div>
      </div>
    </template>

    <!-- ============ 周历视图 ============ -->
    <template v-else-if="view === 'week'">
      <div class="cb-wk">
        <!-- 列头（周几 + 日期），点选当天 -->
        <div class="cb-wk__heads">
          <span class="cb-wk__heads-spacer" />
          <button
            v-for="col in weekDays"
            :key="col.key"
            type="button"
            class="cb-wk__head"
            :class="{ 'cb-wk__head--today': col.isToday, 'cb-wk__head--selected': col.key === selectedKey }"
            @click="selectDate(col.key)"
          >
            <span class="cb-wk__head-num">{{ col.label }} {{ col.day }}</span>
            <span class="cb-wk__head-lunar">{{ col.lunar }}</span>
          </button>
        </div>
        <!-- 全天区：无时间日程 -->
        <div class="cb-wk__allday">
          <span class="cb-wk__allday-label">全天</span>
          <div
            v-for="col in weekDays"
            :key="col.key"
            class="cb-wk__allday-col"
            :class="{ 'cb-wk__col--selected': col.key === selectedKey }"
          >
            <span v-for="item in allDayOf(col.items)" :key="item.id" class="cb-wk__allchip" :title="item.text">
              <span class="cb-wk__allchip-text" @click="openEdit(item, col.key)">{{ item.text }}</span>
              <button class="cb-iconbtn" type="button" aria-label="删除日程" @click="removeAt(item, col.key)">
                <n-icon :size="11" :component="TrashOutline" />
              </button>
            </span>
          </div>
        </div>
        <!-- 时间网格：左侧小时刻度 + 7 天列，事件块按时间定位 -->
        <div class="cb-wk__scroll">
          <div class="cb-wk__canvas" :style="canvasStyle">
            <div class="cb-wk__hourcol">
              <span
                v-for="h in HOUR_COUNT"
                :key="h"
                class="cb-wk__hour"
                :style="{ top: `${(h - 1) * hourH + 2}px` }"
              >
                {{ HOUR_START + h - 1 }}:00
              </span>
            </div>
            <div
              v-for="col in weekDays"
              :key="col.key"
              class="cb-wk__col cb-wk__col--timed"
              :class="{ 'cb-wk__col--today': col.isToday, 'cb-wk__col--selected': col.key === selectedKey }"
              @click="onSlotClick(col, $event)"
            >
              <div
                v-for="ev in dayEvents(col.items)"
                :key="ev.item.id"
                class="cb-wk__event"
                :style="{
                  top: `${ev.top}px`,
                  height: `${ev.height}px`,
                  left: `${ev.left}%`,
                  width: `${ev.width}%`,
                  borderLeftColor: ev.color
                }"
                :title="ev.item.time ? `${ev.item.time}${ev.item.endTime ? `–${ev.item.endTime}` : ''} ${ev.item.text}` : ev.item.text"
                @click.stop="openEdit(ev.item, col.key)"
              >
                <span v-if="ev.item.time" class="cb-wk__event-time">
                  {{ ev.item.time }}<template v-if="ev.item.endTime">–{{ ev.item.endTime }}</template>
                </span>
                <span class="cb-wk__event-text">{{ ev.item.text }}</span>
                <button
                  class="cb-iconbtn cb-wk__event-del"
                  type="button"
                  aria-label="删除日程"
                  @click.stop="removeAt(ev.item, col.key)"
                >
                  <n-icon :size="11" :component="TrashOutline" />
                </button>
              </div>
            </div>
            <!-- 红色当前时刻线（仅今天在视图周内时显示） -->
            <div v-if="nowVisible" class="cb-wk__nowline" :style="{ top: `${nowTop}px` }">
              <span class="cb-wk__nowdot" />
            </div>
          </div>
        </div>
        <!-- 添加入口（与月历共用弹窗） -->
        <div class="cb-ed cb-ed--week">
          <div class="cb-ed__form">
            <n-button size="small" type="primary" @click="openAdd()">
              <n-icon :size="13" :component="AddOutline" />
              添加 日程 / 重要日
            </n-button>
          </div>
        </div>
      </div>
    </template>

    <!-- ============ 添加/编辑弹窗（日程 / 重要日） ============ -->
    <n-modal v-model:show="showDialog" preset="card" :title="dialogTitle" style="width: 440px; max-width: 90vw">
      <n-tabs v-model:value="dialogTab" type="line" size="small">
        <n-tab-pane name="schedule" tab="日程">
          <div class="cb-dlg">
            <n-input
              v-model:value="fText"
              maxlength="60"
              placeholder="标题，必填"
              @keydown.enter.prevent="submitSchedule"
            />
            <div class="cb-dlg__row">
              <span class="cb-dlg__label">全天</span>
              <n-switch v-model:value="fAllDay" size="small" />
            </div>
            <div class="cb-dlg__row">
              <span class="cb-dlg__label">开始日期</span>
              <input v-model="fDate" class="cb-dlg__date" type="date" />
            </div>
            <div class="cb-dlg__row">
              <span class="cb-dlg__label">重复</span>
              <n-select
                :value="fRepeat"
                :options="REPEAT_OPTIONS"
                size="small"
                style="width: 150px"
                @update:value="(v: string | number | null) => (fRepeat = (v as RepeatKind) ?? 'none')"
              />
            </div>
            <div v-if="fRepeat === 'none'" class="cb-dlg__row">
              <span class="cb-dlg__label">结束日期（跨天每天各建一条）</span>
              <input v-model="fEndDate" class="cb-dlg__date" type="date" :min="fDate" />
            </div>
            <template v-if="!fAllDay">
              <div class="cb-dlg__row">
                <span class="cb-dlg__label">开始时间</span>
                <input v-model="fTime" class="cb-dlg__date" type="time" />
              </div>
              <div class="cb-dlg__row">
                <span class="cb-dlg__label">结束时间（留空按 1 小时）</span>
                <input v-model="fEndTime" class="cb-dlg__date" type="time" />
              </div>
              <div class="cb-dlg__row">
                <span class="cb-dlg__label">提前提醒</span>
                <n-select
                  :value="fLead"
                  :options="LEAD_OPTIONS"
                  size="small"
                  style="width: 150px"
                  @update:value="(v: string | number | null) => (fLead = Number(v ?? DEFAULT_LEAD))"
                />
              </div>
              <div class="cb-dlg__row">
                <span class="cb-dlg__label">重要提醒（到点弹窗响铃）</span>
                <n-switch v-model:value="fImportant" size="small" />
              </div>
            </template>
            <div class="cb-dlg__row cb-dlg__row--top">
              <span class="cb-dlg__label">说明</span>
              <n-input
                v-model:value="fDesc"
                type="textarea"
                :rows="2"
                maxlength="500"
                placeholder="补充说明（可选）"
              />
            </div>
            <div class="cb-dlg__row cb-dlg__row--top">
              <span class="cb-dlg__label">附件</span>
              <div class="cb-dlg__files">
                <n-button size="tiny" quaternary type="primary" @click="pickFiles">＋ 添加附件</n-button>
                <input ref="fileInput" class="cb-dlg__file-hidden" type="file" multiple @change="onFilesPicked" />
                <div v-for="a in savedFiles" :key="a.name" class="cb-dlg__file">
                  <span class="cb-dlg__file-name" :title="a.name">{{ a.name }}（{{ fmtSize(a.size) }}）</span>
                  <button class="cb-iconbtn" type="button" aria-label="打开附件" @click="openAttachment(a.name)">
                    <n-icon :size="12" :component="FolderOpenOutline" />
                  </button>
                  <button class="cb-iconbtn" type="button" aria-label="删除附件" @click="removeAttachment(a.name)">
                    <n-icon :size="12" :component="TrashOutline" />
                  </button>
                </div>
                <div v-for="(f, i) in fFiles" :key="`${f.name}-${i}`" class="cb-dlg__file">
                  <span class="cb-dlg__file-name" :title="f.name">
                    {{ f.name }}（{{ fmtSize(f.size) }}）<template v-if="f.size > MAX_UPLOAD">· 超 20MB 不上传</template>
                  </span>
                  <button class="cb-iconbtn" type="button" aria-label="移除附件" @click="fFiles.splice(i, 1)">
                    <n-icon :size="12" :component="TrashOutline" />
                  </button>
                </div>
              </div>
            </div>
            <div v-if="editingId && fRepeat !== 'none'" class="cb-dlg__hint">
              重复日程按规则展开到各天，修改/删除作用于整个系列
            </div>
            <div class="cb-dlg__foot">
              <n-button v-if="editingId" size="small" quaternary type="error" @click="removeAndClose">删除</n-button>
              <n-button size="small" type="primary" :disabled="fText.trim().length === 0" @click="submitSchedule">
                {{ editingId ? '保存' : '添加' }}
              </n-button>
            </div>
          </div>
        </n-tab-pane>
        <n-tab-pane name="important" tab="重要日">
          <div class="cb-dlg">
            <n-input
              v-model:value="fImpText"
              maxlength="30"
              placeholder="生日 / 纪念日 / 考试…"
              @keydown.enter.prevent="submitImportant"
            />
            <div class="cb-dlg__row">
              <span class="cb-dlg__label">日期</span>
              <input v-model="fImpDate" class="cb-dlg__date" type="date" />
            </div>
            <div class="cb-dlg__row">
              <span class="cb-dlg__label">计时</span>
              <n-radio-group v-model:value="fImpMode" size="small">
                <n-radio-button value="countup">正数日</n-radio-button>
                <n-radio-button value="countdown">倒数日</n-radio-button>
              </n-radio-group>
            </div>
            <div class="cb-dlg__foot">
              <n-button size="small" type="primary" :disabled="fImpText.trim().length === 0" @click="submitImportant">
                添加
              </n-button>
            </div>
            <div v-if="importantDays.length > 0" class="cb-dlg__list">
              <span v-for="d in importantDays" :key="d.id" class="cb-dlg__imp">
                <span class="cb-dlg__imp-text" :title="impTip(d)">★ {{ d.text }}（{{ d.dateKey }}）</span>
                <button class="cb-iconbtn" type="button" aria-label="删除重要日" @click="removeImportantDay(d.id)">
                  <n-icon :size="12" :component="TrashOutline" />
                </button>
              </span>
            </div>
          </div>
        </n-tab-pane>
      </n-tabs>
    </n-modal>
  </div>
</template>

<style scoped>
/*
 * 配色/字号通过 CSS 变量声明：默认值是插件页完整态（白底浅色 macOS 风），
 * compact 挂件态整体覆盖为半透明 + 小一档的字号行高。
 */
.cboard {
  --cb-accent: #0a84ff;
  --cb-text: #1d1d1f;
  --cb-text-2: #6e6e73;
  --cb-text-3: #a1a1a6;
  --cb-border: rgba(15, 23, 42, 0.1);
  --cb-panel: #f5f5f7;
  --cb-input-bg: #ffffff;
  --cb-seg-bg: rgba(120, 120, 128, 0.12);
  --cb-hover: rgba(10, 132, 255, 0.08);
  --cb-chip-text: #3c3c43;
  --cb-danger: #e5484d;
  --cb-fs-lg: 17px;
  --cb-fs: 13px;
  --cb-fs-sm: 12px;
  --cb-fs-xs: 11px;
  --cb-r: 12px;

  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  /* 撑满父容器高度：父级是 flex 列（插件页 .dcal__main / 挂件 .cal__card），
     不加 flex:1 组件会按内容收缩，月历网格被压扁、下方留大片空白 */
  flex: 1;
  min-height: 0;
  overflow: hidden;
  color: var(--cb-text);
  font-family: -apple-system, 'PingFang SC', 'Segoe UI', sans-serif;
  user-select: none;
}

.cboard--compact {
  --cb-panel: rgba(255, 255, 255, 0.45);
  --cb-input-bg: rgba(255, 255, 255, 0.85);
  --cb-hover: rgba(10, 132, 255, 0.12);
  --cb-fs-lg: 15px;
  --cb-fs: 12px;
  --cb-fs-sm: 11px;
  --cb-fs-xs: 10px;
  --cb-r: 10px;
  gap: 6px;
}

/* ------------------------------ 紧凑态顶栏 ------------------------------ */
.cb-head {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: none;
  height: 26px;
  gap: 2px;
  cursor: move;
}

.cb-head__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--cb-text);
  font-size: var(--cb-fs);
  font-weight: 600;
  text-align: center;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cb-head__nav {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  color: var(--cb-text-2);
  background: transparent;
  border: none;
  border-radius: 7px;
  cursor: pointer;
}

.cb-head__nav--ghost {
  visibility: hidden;
}

.cb-head__nav:hover {
  color: var(--cb-text);
  background: var(--cb-hover);
}

.cb-head__lock {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  margin-left: 4px;
  padding: 0;
  color: var(--cb-text-2);
  background: transparent;
  border: none;
  border-radius: 7px;
  cursor: pointer;
}

.cb-head__lock:hover {
  color: var(--cb-primary, #0a84ff);
  background: rgba(10, 132, 255, 0.12);
}

/* 锁定态：常亮蓝底标识「拖动已禁用」 */
.cb-head__lock--on {
  color: #0a84ff;
  background: rgba(10, 132, 255, 0.16);
}

/* ------------------------------ 视图 tab（两态共用） ------------------------------ */
.cb-tabs {
  display: flex;
  flex: none;
  gap: 3px;
  padding: 3px;
  background: var(--cb-seg-bg);
  border-radius: 9px;
}

.cb-tabs__item {
  flex: 1;
  height: 22px;
  padding: 0;
  overflow: hidden;
  color: var(--cb-text-2);
  font-size: var(--cb-fs-xs);
  background: transparent;
  border: none;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
}

.cb-tabs__item--active {
  color: var(--cb-text);
  font-weight: 600;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12);
}

/* ------------------------------ 完整态顶栏 ------------------------------ */
.cb-head-full {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
  gap: 12px;
}

.cb-head-full__left {
  display: flex;
  align-items: baseline;
  flex: 1;
  min-width: 0;
  gap: 8px;
}

.cb-head-full__view {
  color: var(--cb-text);
  font-size: var(--cb-fs-lg);
  font-weight: 700;
}

.cb-head-full__title {
  overflow: hidden;
  color: var(--cb-text-2);
  font-size: var(--cb-fs-sm);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cb-tabs--full {
  flex: none;
  width: 280px;
  padding: 3px;
}

.cb-head-full__nav {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

.cb-head-full__today {
  height: 24px;
  padding: 0 10px;
  color: var(--cb-accent);
  font-size: var(--cb-fs-sm);
  background: transparent;
  border: none;
  border-radius: 7px;
  cursor: pointer;
}

.cb-head-full__today:hover {
  background: var(--cb-hover);
}

/* ------------------------------ 月历视图 ------------------------------ */
.cb-mo__week {
  display: grid;
  flex: none;
  grid-template-columns: repeat(7, 1fr);
  height: 16px;
}

.cb-mo__week-item {
  color: var(--cb-text-3);
  font-size: var(--cb-fs-xs);
  line-height: 16px;
  text-align: center;
}

.cb-mo__grid {
  display: grid;
  flex: 1;
  min-height: 140px;
  grid-template-columns: repeat(7, 1fr);
  grid-template-rows: repeat(6, 1fr);
  /* 网格线：格与格之间浅色单实线（单元格提供右/下边线，容器补左/上边线） */
  gap: 0;
  border-top: 1px solid var(--cb-border);
  border-left: 1px solid var(--cb-border);
}

.cb-mo__day {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  overflow: hidden;
  padding: 2px;
  color: var(--cb-text);
  background: transparent;
  /* 透明边框供选中态描边用；右/下边线构成网格浅色单实线 */
  border: 1px solid transparent;
  border-right-color: var(--cb-border);
  border-bottom-color: var(--cb-border);
  border-radius: 0;
  cursor: pointer;
}

.cb-mo__day:hover {
  background: var(--cb-hover);
}

.cb-mo__day-row {
  display: flex;
  flex: none;
  align-items: baseline;
  justify-content: center;
  gap: 3px;
}

.cb-mo__day-num {
  flex: none;
  color: var(--cb-text);
  font-size: 12px;
  font-weight: 500;
  line-height: 16px;
}

/* 农历：阳历右侧小字淡色（参考图风格） */
.cb-mo__day-lunar {
  flex: none;
  color: var(--cb-text-3);
  font-size: 10px;
  line-height: 16px;
}

/* 今天：蓝底白字小圆角方块（不用圆点，配合直角网格风格） */
.cb-mo__day--today .cb-mo__day-num {
  min-width: 18px;
  margin: 0 auto;
  color: #ffffff;
  font-weight: 700;
  background: var(--cb-accent);
  border-radius: 4px;
}

/* 非当月日期：整格灰底 + 文字淡化（与当月日期明确区分） */
.cb-mo__day--dim {
  color: var(--cb-text-3);
  background: var(--cb-seg-bg);
}

.cb-mo__day--dim .cb-mo__day-num {
  color: var(--cb-text-3);
  opacity: 0.55;
}

.cb-mo__day--selected {
  border-color: rgba(10, 132, 255, 0.6);
  background: rgba(10, 132, 255, 0.1);
}

/* 待规划事项拖放悬停：蓝色虚线框提示「松手落到这天」 */
.cb-mo__day--drop {
  background: rgba(10, 132, 255, 0.14);
  box-shadow: inset 0 0 0 1.5px rgba(10, 132, 255, 0.8);
}

.cb-mo__chip {
  overflow: hidden;
  margin-top: 1px;
  padding-left: 4px;
  color: var(--cb-chip-text);
  font-size: var(--cb-fs-xs);
  line-height: 14px;
  text-align: left;
  white-space: nowrap;
  text-overflow: ellipsis;
  border-left: 2px solid var(--cb-accent);
  border-radius: 1px;
}

/* 重要日星标条目：琥珀色系，与普通日程区分 */
.cb-mo__chip--imp {
  color: var(--cb-text);
  background: rgba(255, 209, 102, 0.16);
  border-left: 2px solid #ffd166;
}

.cb-mo__chip-time {
  margin-right: 2px;
  color: var(--cb-text-2);
  font-size: 9px;  font-variant-numeric: tabular-nums;
}

.cb-mo__more {
  color: var(--cb-text-3);
  font-size: var(--cb-fs-xs);
  line-height: 12px;
  text-align: center;
}

/* ------------------------------ 日程编辑面板 ------------------------------ */
.cb-ed {
  display: flex;
  flex-direction: column;
  flex: none;
  gap: 4px;
  min-height: 108px;
  max-height: 150px;
  padding: 8px;
  background: var(--cb-panel);
  border-radius: var(--cb-r);
}

.cboard--compact .cb-ed {
  min-height: 104px;
  max-height: 118px;
}

.cb-ed__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex: none;
}

.cb-ed__date {
  color: var(--cb-text);
  font-size: var(--cb-fs-sm);
  font-weight: 600;
}

.cb-ed__count {
  color: var(--cb-text-3);
  font-size: var(--cb-fs-xs);
}

.cb-ed__list {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 4px;
  overflow-y: auto;
}

.cb-ed__pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  padding: 2px 4px 2px 8px;
  background: var(--cb-seg-bg);
  border-radius: 9px;
}

.cb-ed__pill-time {
  flex: none;
  color: var(--cb-text-2);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.cb-ed__pill-text {
  overflow: hidden;
  color: var(--cb-chip-text);
  font-size: var(--cb-fs-xs);
  line-height: 16px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cb-ed__empty {
  padding: 8px 0;
  color: var(--cb-text-3);
  font-size: var(--cb-fs-xs);
  text-align: center;
}

.cb-ed__form {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

/* ------------------------------ 周历视图 ------------------------------ */
.cb-wk {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 4px;
}

.cb-wk__allday {
  display: grid;
  flex: none;
  grid-template-columns: 44px repeat(7, 1fr);
  gap: 2px;
  min-height: 30px;
  max-height: 64px;
  padding: 2px 0;
  overflow-y: auto;
}

.cb-wk__allday-label {
  color: var(--cb-text-3);
  font-size: var(--cb-fs-xs);
  line-height: 26px;
  text-align: right;
  padding-right: 6px;
}

.cb-wk__allday-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cb-wk__allchip {
  display: flex;
  align-items: center;
  gap: 1px;
  padding-left: 4px;
  background: var(--cb-seg-bg);
  border-radius: 4px;
}

.cb-wk__allchip-text {
  overflow: hidden;
  flex: 1;
  min-width: 0;
  color: var(--cb-chip-text);
  font-size: var(--cb-fs-xs);
  line-height: 16px;
  white-space: nowrap;
  text-overflow: ellipsis;
  border: none;
  background: transparent;
  cursor: pointer;
}

.cb-wk__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.cb-wk__canvas {
  position: relative;
  display: flex;
  min-width: 0;
}

.cb-wk__hourcol {
  position: relative;
  flex: none;
  width: 44px;
}

.cb-wk__hour {
  position: absolute;
  right: 6px;
  color: var(--cb-text-3);
  font-size: 9px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.cb-wk__col {
  flex: 1;
  min-width: 0;
  border: 1px solid transparent;
  border-radius: 6px;
}

/* 时间列：每小时的分隔线（随 --cb-hh-px 行高变化） */
.cb-wk__col--timed {
  position: relative;
  background-image: repeating-linear-gradient(
    to bottom,
    transparent 0,
    transparent calc(var(--cb-hh-px, 44px) - 1px),
    var(--cb-border) calc(var(--cb-hh-px, 44px) - 1px),
    var(--cb-border) var(--cb-hh-px, 44px)
  );
  cursor: pointer;
}

.cb-wk__col--today {
  background-color: rgba(10, 132, 255, 0.06);
}

.cb-wk__col--selected {
  border-color: rgba(10, 132, 255, 0.6);
}

.cb-wk__event {
  position: absolute;
  display: flex;
  align-items: center;
  overflow: hidden;
  gap: 2px;
  box-sizing: border-box;
  padding: 0 2px 0 4px;
  background: rgba(255, 255, 255, 0.86);
  border-left: 3px solid var(--cb-accent);
  border-radius: 4px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.1);
  cursor: pointer;
}

.cboard--compact .cb-wk__event {
  background: rgba(255, 255, 255, 0.94);
}

.cb-wk__event:hover {
  background: #ffffff;
}

.cb-wk__event-time {
  flex: none;
  color: var(--cb-text-2);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
}

.cb-wk__event-text {
  overflow: hidden;
  flex: 1;
  min-width: 0;
  color: var(--cb-chip-text);
  font-size: var(--cb-fs-xs);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cb-wk__event-del {
  display: none;
}

.cb-wk__event:hover .cb-wk__event-del {
  display: flex;
}

.cb-wk__nowline {
  position: absolute;
  right: 0;
  left: 44px;
  height: 1px;
  background: #ff3b30;
  pointer-events: none;
}

.cb-wk__nowdot {
  position: absolute;
  top: -3px;
  left: -3px;
  width: 7px;
  height: 7px;
  background: #ff3b30;
  border-radius: 50%;
}

/* 列头（周几 + 日期），放网格下方与全天区对齐 */
.cb-wk__heads {
  display: grid;
  flex: none;
  grid-template-columns: 44px repeat(7, 1fr);
  gap: 2px;
}

.cb-wk__heads-spacer {
  display: block;
}

.cb-wk__head {
  display: flex;
  flex: none;
  align-items: baseline;
  justify-content: center;
  gap: 3px;
  height: 22px;
  padding: 0;
  overflow: hidden;
  color: var(--cb-text-2);
  font-size: var(--cb-fs-xs);
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
}

/* 周历列头农历：小字淡色 */
.cb-wk__head-lunar {
  color: var(--cb-text-3);
  font-size: 10px;
}

.cb-wk__head--today {
  color: var(--cb-accent);
  font-weight: 700;
}

.cb-wk__head--selected {
  color: var(--cb-accent);
}

.cb-iconbtn {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 16px;
  padding: 0;
  color: var(--cb-text-3);
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.cb-iconbtn:hover {
  color: var(--cb-accent);
  background: var(--cb-hover);
}

.cb-iconbtn:hover:has(+ .cb-iconbtn),
.cb-ed__pill .cb-iconbtn:last-of-type:hover {
  color: var(--cb-danger);
  background: rgba(229, 72, 77, 0.12);
}

/* ------------------------------ 添加/编辑弹窗 ------------------------------ */
.cb-dlg {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 4px;
}

.cb-dlg__row {
  display: flex;
  align-items: center;
  flex: none;
  justify-content: space-between;
  gap: 12px;
}

.cb-dlg__label {
  color: var(--cb-text-2);
  font-size: var(--cb-fs-sm);
}

/* 说明/附件这类多行内容：标签顶对齐 */
.cb-dlg__row--top {
  align-items: flex-start;
}

.cb-dlg__row--top > .cb-dlg__label {
  padding-top: 4px;
}

.cb-dlg__files {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

/* 隐藏的原生文件选择框（按钮触发 click） */
.cb-dlg__file-hidden {
  display: none;
}

.cb-dlg__file {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 2px 6px;
  border: 1px solid var(--cb-border);
  border-radius: 6px;
  background: var(--cb-input-bg);
}

.cb-dlg__file-name {
  flex: 1;
  overflow: hidden;
  color: var(--cb-chip-text);
  font-size: var(--cb-fs-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cb-dlg__hint {
  color: var(--cb-text-3);
  font-size: var(--cb-fs-xs);
}

.cb-dlg__date {
  box-sizing: border-box;
  height: 28px;
  padding: 0 6px;
  color: var(--cb-text);
  font-size: var(--cb-fs-sm);
  background: var(--cb-input-bg);
  border: 1px solid var(--cb-border);
  border-radius: 6px;
  outline: none;
}

.cb-dlg__foot {
  display: flex;
  flex: none;
  justify-content: flex-end;
  gap: 8px;
}

.cb-dlg__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 8px;
  border-top: 1px solid var(--cb-border);
}

.cb-dlg__imp {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 4px;
  border-radius: 6px;
}

.cb-dlg__imp:hover {
  background: var(--cb-hover);
}

.cb-dlg__imp-text {
  overflow: hidden;
  color: var(--cb-text);
  font-size: var(--cb-fs-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

<style>
/*
 * 深色主题适配（非 scoped：需要匹配祖先 html[data-theme='dark']）。
 * useTheme 在每个窗口把解析后的主题写入 html[data-theme]，插件页与胶囊窗口统一跟随；
 * 深色值取深蓝夜色系，胶囊深蓝底与主窗口深灰底都能协调。
 */
html[data-theme='dark'] .cboard {
  --cb-text: #e7eaf6;
  --cb-text-2: #a9b1cc;
  --cb-text-3: #7d86a8;
  --cb-border: rgba(255, 255, 255, 0.1);
  --cb-panel: rgba(255, 255, 255, 0.08);
  --cb-input-bg: rgba(255, 255, 255, 0.14);
  --cb-seg-bg: rgba(255, 255, 255, 0.12);
  --cb-hover: rgba(10, 132, 255, 0.3);
  --cb-chip-text: #e7eaf6;
  --cb-danger: #ff6b70;
}

/* 变量覆盖不到的三处硬编码浅色：tab 激活白底 / 周历日程条白底 */
html[data-theme='dark'] .cb-tabs__item--active {
  background: rgba(255, 255, 255, 0.16);
  box-shadow: none;
}

html[data-theme='dark'] .cb-wk__event {
  background: rgba(255, 255, 255, 0.14);
  box-shadow: none;
}

html[data-theme='dark'] .cb-wk__event:hover {
  background: rgba(255, 255, 255, 0.22);
}

/* 选中格蓝底在深色下加重一档，保持可辨识 */
html[data-theme='dark'] .cb-mo__day--selected {
  background: rgba(10, 132, 255, 0.22);
}
</style>
