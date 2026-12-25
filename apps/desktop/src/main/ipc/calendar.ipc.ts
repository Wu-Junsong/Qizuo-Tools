import { mkdir, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { app, shell } from 'electron'
import { CH, type CalendarReminderPayload } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

/**
 * 吸附胶囊日历专用通道（内置工具专用内部通道，不走能力权限模型）：
 * - TOGGLE / STATE：主窗口工具页的开关面板调用（主窗口 kind 不受守卫限制）；
 * - MOVE / MODE / ATTACHMENT_*：仅日历窗口可调（日历窗口 meta kind='overlay'，走 guard.ts
 *   OVERLAY_ALLOWED 白名单；ATTACHMENT_* 另开放给独立工具窗口），服务内部按 sender 校验——
 *   窗口只能移动/切换它自己。
 */

/** 单个附件大小上限：日程附件以小文件为主，超限直接拒绝 */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
/** itemId 只允许 genId 产物字符（字母数字与连字符），防止路径穿越拼出意外目录 */
const ITEM_ID_RE = /^[A-Za-z0-9-]{1,64}$/

/** 附件基目录缓存：null = 未解析 */
let attachmentBase: string | null = null

/**
 * 解析附件基目录：优先安装目录下 attachments/（用户预期「存到安装路径」），
 * 安装目录不可写（Program Files 无管理员权限、只读盘等）时回退 userData/attachments。
 */
async function resolveAttachmentBase(): Promise<string> {
  if (attachmentBase) return attachmentBase
  const exeDir = dirname(app.isPackaged ? app.getPath('exe') : process.execPath)
  const preferred = join(exeDir, 'attachments')
  try {
    await mkdir(preferred, { recursive: true })
    attachmentBase = preferred
  } catch {
    const runtime = getRuntime()
    attachmentBase = join(app.getPath('userData'), 'attachments')
    runtime.logger.warn('calendar-attachment-fallback', `安装目录不可写，附件回退到 ${attachmentBase}`)
  }
  return attachmentBase
}

/** 校验并规范化附件名：去掉任何路径成分，只留文件名本体 */
function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = basename(raw.trim())
  if (!name || name === '.' || name === '..' || name.length > 200) return null
  return name
}

export function registerCalendarIpc(): void {
  handleInvoke<boolean>(CH.CALENDAR_TOGGLE, () => {
    return getRuntime().desktopCalendar.toggle()
  })

  handleInvoke<{ visible: boolean; mode: string; edge: string }>(CH.CALENDAR_STATE, () => {
    const svc = getRuntime().desktopCalendar
    return { visible: svc.isVisible(), ...svc.placement() }
  })

  // 手动拖拽移动：透明窗体上 -webkit-app-region 失效，渲染层按位移增量上报。
  // 服务内部完成工作区钳制 + 左右缘吸附（跨屏幕中线自动换边）
  handleInvoke<{ mode: string; edge: string } | null>(CH.CALENDAR_MOVE, (payload, _meta, event) => {
    const dx = isRecord(payload) ? Number(payload.dx) : NaN
    const dy = isRecord(payload) ? Number(payload.dy) : NaN
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
    return getRuntime().desktopCalendar.move(dx, dy, event.sender.id)
  })

  // 胶囊 ↔ 面板模式切换（改窗口尺寸并按吸附边重新落位）
  handleInvoke<{ mode: string; edge: string } | null>(CH.CALENDAR_MODE, (payload, _meta, event) => {
    const mode = isRecord(payload) ? payload.mode : undefined
    if (mode !== 'pill' && mode !== 'panel') return null
    return getRuntime().desktopCalendar.setMode(mode, event.sender.id)
  })

  // 附件保存：attachments/<itemId>/<name>；data 经结构化克隆传 Uint8Array
  handleInvoke<{ dir: string }>(CH.CALENDAR_ATTACHMENT_SAVE, async (payload) => {
    if (!isRecord(payload)) throw new Error('附件保存参数非法')
    const itemId = typeof payload.itemId === 'string' ? payload.itemId : ''
    const name = sanitizeName(payload.name)
    if (!ITEM_ID_RE.test(itemId) || !name) throw new Error('附件保存参数非法')
    const data = payload.data
    if (!(data instanceof Uint8Array) || data.byteLength === 0) throw new Error('附件内容为空')
    if (data.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('附件超过 20MB 上限')
    const base = await resolveAttachmentBase()
    const dir = join(base, itemId)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, name), data)
    return { dir: base }
  })

  // 系统默认程序打开附件；文件不存在等 shell.openPath 返回错误串
  handleInvoke<boolean>(CH.CALENDAR_ATTACHMENT_OPEN, async (payload) => {
    if (!isRecord(payload)) throw new Error('附件打开参数非法')
    const itemId = typeof payload.itemId === 'string' ? payload.itemId : ''
    const name = sanitizeName(payload.name)
    if (!ITEM_ID_RE.test(itemId) || !name) throw new Error('附件打开参数非法')
    const base = await resolveAttachmentBase()
    const err = await shell.openPath(join(base, itemId, name))
    if (err) throw new Error(err)
    return true
  })

  // 删除附件文件（best-effort：文件已不存在视为成功）
  handleInvoke<boolean>(CH.CALENDAR_ATTACHMENT_DELETE, async (payload) => {
    if (!isRecord(payload)) throw new Error('附件删除参数非法')
    const itemId = typeof payload.itemId === 'string' ? payload.itemId : ''
    const name = sanitizeName(payload.name)
    if (!ITEM_ID_RE.test(itemId) || !name) throw new Error('附件删除参数非法')
    const base = await resolveAttachmentBase()
    await rm(join(base, itemId, name), { force: true })
    return true
  })

  // 到点桌面提醒弹窗：SHOW 由检测到响铃的渲染层窗口调用（snooze 占位已在渲染层落好，
  // 多窗口同帧只会有一个走到这里）；GET/CLOSE 仅提醒弹窗窗口自身（服务内按 sender 校验）
  handleInvoke<boolean>(CH.CALENDAR_REMINDER_SHOW, (payload) => {
    if (!isRecord(payload)) throw new Error('提醒弹窗参数非法')
    const dateKey = typeof payload.dateKey === 'string' ? payload.dateKey : ''
    const id = typeof payload.id === 'string' ? payload.id : ''
    const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, 100) : ''
    const time = typeof payload.time === 'string' ? payload.time : ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !ITEM_ID_RE.test(id) || !text || !/^\d{1,2}:\d{2}$/.test(time)) {
      throw new Error('提醒弹窗参数非法')
    }
    const endTime = typeof payload.endTime === 'string' && /^\d{1,2}:\d{2}$/.test(payload.endTime) ? payload.endTime : undefined
    const desc = typeof payload.desc === 'string' && payload.desc.trim() ? payload.desc.trim().slice(0, 200) : undefined
    return getRuntime().desktopCalendar.showReminder({ dateKey, id, text, time, endTime, desc })
  })

  handleInvoke<CalendarReminderPayload | null>(CH.CALENDAR_REMINDER_GET, () => {
    return getRuntime().desktopCalendar.getReminder()
  })

  handleInvoke<boolean>(CH.CALENDAR_REMINDER_CLOSE, (_payload, _meta, event) => {
    return getRuntime().desktopCalendar.closeReminder(event.sender.id)
  })
}
