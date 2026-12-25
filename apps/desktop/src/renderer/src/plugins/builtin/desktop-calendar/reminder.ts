import {
  DEFAULT_LEAD,
  dateKey,
  findUpcoming,
  isNotified,
  markNotified,
  schedules,
  schedulesOn,
  timeToMinutes,
  type ScheduleItem
} from './calendar-store'

/**
 * 临近日程提醒（胶囊窗口与插件工具页各跑一份轮询）。
 *
 * 两段提醒：
 * - 开始前 lead 分钟（每条日程可设，缺省 5）：系统通知一次（'soon'，一次性）；
 * - 开始 → 结束：重要提醒进入「响铃」状态——弹应用内确认弹窗 + 系统通知，
 *   用户可「稍后提醒」（按所选间隔反复提醒，默认 5 分钟，像手机闹钟）
 *   或「知道了」结束；普通提醒只系统通知一次；事件结束自动停止。
 * 重复日程按今天的展开出现判定，sig 带出现日期，每次出现各提醒一次。
 *
 * 跨窗口去重：弹出时先写 snooze 占位（localStorage + storage 事件同步），
 * 另一个窗口的轮询看到未到点就不再弹；「知道了」写入已提醒标记。
 * 全天日程（无时间字段）不提醒。
 * 弹窗是**桌面级独立窗口**（主进程 /overlay/calendar-reminder 路由，屏幕右下角置顶），
 * 不是软件内的 NModal——软件内弹窗会被小尺寸胶囊窗口裁掉（见 docs/踩坑记录.md）。
 */

export interface ActiveReminder {
  dateKey: string
  item: ScheduleItem
  /** 结束时刻（当日分钟数，含默认 1 小时） */
  endMinutes: number
}

/** 稍后提醒时间戳表：`dateKey|id` → 下次提醒的 epoch 毫秒（跨窗口共享） */
const SNOOZE_KEY = 'qizuo:desktop-calendar:snooze'

function loadSnooze(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(SNOOZE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const map: Record<string, number> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) map[k] = v
    }
    return map
  } catch {
    return {}
  }
}

let snooze = loadSnooze()

function persistSnooze(): void {
  try {
    // 顺带清理已过期的占位
    const now = Date.now()
    for (const [k, v] of Object.entries(snooze)) {
      if (v < now - 86_400_000) delete snooze[k]
    }
    window.localStorage.setItem(SNOOZE_KEY, JSON.stringify(snooze))
  } catch {
    // 存储不可用静默：本会话仍可提醒
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (ev) => {
    if (ev.key !== null && ev.key !== SNOOZE_KEY) return
    snooze = loadSnooze()
  })
}

function sigOf(dateKeyStr: string, id: string): string {
  return `${dateKeyStr}|${id}`
}

/** 找出「已开始且未结束」的日程（当天，含重复日程在今天的展开；全天日程无开始时刻不响铃） */
export function findActiveEvent(now: Date): ActiveReminder | null {
  const today = dateKey(now)
  const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60
  let best: ActiveReminder | null = null
  for (const item of schedulesOn(schedules.value, today)) {
    const start = timeToMinutes(item.time)
    if (start === null) continue
    const end = Math.max(timeToMinutes(item.endTime) ?? start + 60, start + 1)
    if (nowMin < start || nowMin > end) continue
    if (!best || start < (timeToMinutes(best.item.time) ?? 0)) best = { dateKey: today, item, endMinutes: end }
  }
  return best
}

/** 「正在进行」的提示文案（胶囊红点悬停用） */
export function activeTip(ev: ActiveReminder): string {
  const end = `${String(Math.floor(ev.endMinutes / 60)).padStart(2, '0')}:${String(ev.endMinutes % 60).padStart(2, '0')}`
  return `${ev.item.time ?? ''}–${end} ${ev.item.text} · 进行中`
}

function sysNotify(title: string, body: string): void {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const n = new Notification(title, { body })
    n.onclick = (): void => {
      window.focus()
      n.close()
    }
  } catch {
    // 通知构造失败静默（系统不支持等），不影响弹窗提醒
  }
}

/** 「稍后提醒」：按所选分钟数推迟，到点再次响铃（桌面弹窗窗口写，跨窗口共享） */
export function snoozeBySig(dk: string, id: string, minutes: number): void {
  snooze[sigOf(dk, id)] = Date.now() + minutes * 60_000
  persistSnooze()
}

/** 「知道了」：本次出现不再提醒（桌面弹窗窗口写，跨窗口共享） */
export function dismissBySig(dk: string, id: string): void {
  markNotified(dk, id, 'now')
  delete snooze[sigOf(dk, id)]
  persistSnooze()
}

/** 启动提醒轮询（15s 步进：响铃判定与弹窗去重都依赖它） */
export function useScheduleReminder(): void {
  if (typeof Notification === 'undefined') return
  if (Notification.permission === 'default') void Notification.requestPermission()

  window.setInterval(() => {
    const now = new Date()

    // 开始前按各条目的提前量系统通知一次（lead=0 不提前；重复日程按今天的出现判定）
    const soon = findUpcoming(schedules.value, 2880, now, (it) => it.lead ?? DEFAULT_LEAD)
    if (soon && soon.minutesUntil > 0.25 && !isNotified(soon.dateKey, soon.item.id, 'soon')) {
      markNotified(soon.dateKey, soon.item.id, 'soon')
      sysNotify(`即将开始 · ${soon.item.time ?? ''}`, soon.item.text)
    }

    // 开始 → 结束：重要提醒弹**桌面级提醒窗**（独立置顶小窗口）+ 系统通知；
    // 普通提醒只系统通知一次，不弹窗
    const active = findActiveEvent(now)
    if (active) {
      const sig = sigOf(active.dateKey, active.item.id)
      const snoozeAt = snooze[sig] ?? 0
      if (!isNotified(active.dateKey, active.item.id, 'now') && Date.now() >= snoozeAt) {
        if (active.item.important === false) {
          markNotified(active.dateKey, active.item.id, 'now')
          sysNotify(`日程开始 · ${active.item.time ?? ''}`, active.item.text)
        } else {
          // 先落 5 分钟占位再弹：另一窗口同帧轮询时看到未到点，不会重复弹
          snooze[sig] = Date.now() + 5 * 60_000
          persistSnooze()
          void window.qizuo?.calendar.reminder.show({
            dateKey: active.dateKey,
            id: active.item.id,
            text: active.item.text,
            time: active.item.time ?? '',
            endTime: active.item.endTime,
            desc: active.item.desc
          })
          sysNotify(`日程开始 · ${active.item.time ?? ''}`, active.item.text)
        }
      }
    }
  }, 15_000)
}
