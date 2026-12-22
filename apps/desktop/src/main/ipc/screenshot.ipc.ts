import { CH } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

/**
 * 截图覆盖层专用通道：发起方是 WindowManager 创建的覆盖窗口（meta kind = 'overlay'），
 * 普通主/工具窗口调用会被 guard 直接拒绝。
 */
export function registerScreenshotOverlayIpc(): void {
  handleInvoke(CH.OVERLAY_GET, (_payload, meta, event) => {
    if (meta.kind !== 'overlay') throw new Error('覆盖层通道仅限覆盖窗口调用')
    const wcId = event.sender.id
    // 截图/取色覆盖层与录制区域选择覆盖层共用此通道，按发起窗口取各自会话内容
    const runtime = getRuntime()
    return runtime.screenshotOverlay.getFor(wcId) ?? runtime.recordRegion.getFor(wcId)
  })

  handleInvoke(CH.OVERLAY_DONE, (payload, meta, event) => {
    if (meta.kind !== 'overlay') throw new Error('覆盖层通道仅限覆盖窗口调用')
    if (!isRecord(payload)) throw new Error('覆盖层结果格式不正确')
    const cancelled = payload.cancelled === true
    const dataUrl = typeof payload.dataUrl === 'string' ? payload.dataUrl : undefined
    const hex = typeof payload.hex === 'string' ? payload.hex : undefined
    getRuntime().screenshotOverlay.submit(event.sender.id, { cancelled, dataUrl, hex })
    return true
  })
}
