import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  AppError,
  CH,
  MSG,
  STANDALONE_ALLOWED,
  type IpcResult
} from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { mapSqliteError } from '../db/errors'
import type { WindowMeta } from '../app/window-manager'

/** 覆盖层窗口（截图框选 / 取色 / 录制区域选择 / 桌面日历小组件）允许调用的通道 */
const OVERLAY_ALLOWED: ReadonlySet<string> = new Set<string>([
  CH.OVERLAY_GET,
  CH.OVERLAY_DONE,
  CH.RECORD_REGION_DONE,
  // 日历胶囊窗口也注册为 kind='overlay'：只放开自身拖拽移动、模式切换、附件与提醒弹窗通道
  CH.CALENDAR_MOVE,
  CH.CALENDAR_MODE,
  CH.CALENDAR_ATTACHMENT_SAVE,
  CH.CALENDAR_ATTACHMENT_OPEN,
  CH.CALENDAR_ATTACHMENT_DELETE,
  CH.CALENDAR_REMINDER_SHOW,
  CH.CALENDAR_REMINDER_GET,
  CH.CALENDAR_REMINDER_CLOSE
])

/** 权限确认窗口允许调用的通道：仅取弹窗内容与提交决策 */
const PERMISSION_ALLOWED: ReadonlySet<string> = new Set<string>([
  CH.PERMISSION_GET,
  CH.PERMISSION_ANSWER,
  CH.PERMISSION_RESIZE,
  CH.PERMISSION_MOVE
])

function verifySender(event: IpcMainInvokeEvent, channel: string): WindowMeta {
  const runtime = getRuntime()
  const meta = runtime.windows.metaFor(event.sender.id)
  if (!meta) {
    throw new AppError('PERMISSION_DENIED', '未知窗口来源，已拒绝')
  }
  if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
    throw new AppError('PERMISSION_DENIED', '拒绝来自子框架的调用')
  }
  if (meta.kind === 'overlay' && !OVERLAY_ALLOWED.has(channel)) {
    throw new AppError('PERMISSION_DENIED', '覆盖层窗口只允许截图相关通道')
  }
  if (meta.kind === 'permission' && !PERMISSION_ALLOWED.has(channel)) {
    throw new AppError('PERMISSION_DENIED', '权限确认窗口只允许权限相关通道')
  }
  if (meta.kind === 'tool' && !STANDALONE_ALLOWED.has(channel)) {
    throw new AppError('PERMISSION_DENIED', MSG.WINDOW_UNSUPPORTED)
  }
  return meta
}

/**
 * 所有 invoke handler 的统一包装：来源校验 → 窗口类型 × 通道白名单 → 业务处理 → IpcResult 信封。
 * 原始异常只写日志，不把堆栈返回给渲染层。
 */
export function handleInvoke<T>(
  channel: string,
  handler: (payload: unknown, meta: WindowMeta, event: IpcMainInvokeEvent) => T | Promise<T>
): void {
  ipcMain.handle(channel, async (event, payload: unknown): Promise<IpcResult<T>> => {
    const started = Date.now()
    const runtime = getRuntime()
    try {
      const meta = verifySender(event, channel)
      const data = await handler(payload, meta, event)
      const cost = Date.now() - started
      if (cost > 200) runtime.logger.warn('ipc-slow', `${channel} ${cost}ms`)
      return { code: 'OK', data }
    } catch (err) {
      const mapped = mapSqliteError(err)
      runtime.logger.warn('ipc-failed', `${channel} code=${mapped.code} message=${mapped.message}`)
      // 原始错误单独记一条（含堆栈），否则像"操作失败"这类映射消息无法定位真因
      runtime.logger.warn(
        'ipc-error-detail',
        err instanceof Error ? (err.stack ?? err.message) : String(err)
      )
      return { code: mapped.code, message: mapped.message }
    }
  })
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
