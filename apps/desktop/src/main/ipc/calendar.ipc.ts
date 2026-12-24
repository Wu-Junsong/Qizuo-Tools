import { CH } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

/**
 * 吸附胶囊日历专用通道（内置工具专用内部通道，不走能力权限模型）：
 * - TOGGLE / STATE：主窗口工具页的开关面板调用（主窗口 kind 不受守卫限制）；
 * - MOVE / MODE：仅日历窗口可调（日历窗口 meta kind='overlay'，走 guard.ts
 *   OVERLAY_ALLOWED 白名单），服务内部按 sender 校验——窗口只能移动/切换它自己。
 */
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
}
