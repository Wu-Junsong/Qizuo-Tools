import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  AppError,
  MSG,
  STANDALONE_ALLOWED,
  type IpcResult
} from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { mapSqliteError } from '../db/errors'
import type { WindowMeta } from '../app/window-manager'

function verifySender(event: IpcMainInvokeEvent, channel: string): WindowMeta {
  const runtime = getRuntime()
  const meta = runtime.windows.metaFor(event.sender.id)
  if (!meta) {
    throw new AppError('PERMISSION_DENIED', '未知窗口来源，已拒绝')
  }
  if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
    throw new AppError('PERMISSION_DENIED', '拒绝来自子框架的调用')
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
      return { code: mapped.code, message: mapped.message }
    }
  })
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
