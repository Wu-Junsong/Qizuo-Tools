import { BrowserWindow, screen } from 'electron'
import { CH } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

/**
 * 桌面日历专用通道（内置工具专用内部通道，不走能力权限模型）：
 * - TOGGLE / STATE：主窗口工具页的开关面板调用（主窗口 kind 不受守卫限制）；
 * - MOVE：仅日历窗口可调（日历窗口 meta kind='overlay'，走 guard.ts OVERLAY_ALLOWED 白名单），
 *   处理器按 sender 反查宿主窗口再位移——窗口只能移动它自己。
 */
export function registerCalendarIpc(): void {
  handleInvoke<boolean>(CH.CALENDAR_TOGGLE, () => {
    return getRuntime().desktopCalendar.toggle()
  })

  handleInvoke<{ visible: boolean }>(CH.CALENDAR_STATE, () => {
    return { visible: getRuntime().desktopCalendar.isVisible() }
  })

  // 手动拖拽移动：透明窗体上 -webkit-app-region 失效，渲染层按位移增量上报
  handleInvoke<boolean>(CH.CALENDAR_MOVE, (payload, _meta, event) => {
    const dx = isRecord(payload) ? Number(payload.dx) : NaN
    const dy = isRecord(payload) ? Number(payload.dy) : NaN
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false
    // WebContents 在此版本类型里没有 getOwnerBrowserWindow，用窗口列表反查宿主
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.id === event.sender.id)
    if (!win || win.isDestroyed()) return false
    const [x = 0, y = 0] = win.getPosition()
    // 拖拽目标位置钳制在目标屏幕的工作区内（任务栏以外），保证卡片不会拖出屏幕看不见。
    // 目标屏幕按「未钳制的目标位置中心点」就近判断（getDisplayNearestPoint）：
    // 这样向副屏拖动时中心点一旦越过屏幕分界，钳制基准就切换到副屏，
    // 窗口可以跨屏移动；若按窗口当前 bounds 找屏幕，窗口会被永远锁死在起始屏。
    const [w = 0, h = 0] = win.getSize()
    const nx0 = x + Math.round(dx)
    const ny0 = y + Math.round(dy)
    const { workArea } = screen.getDisplayNearestPoint({ x: nx0 + w / 2, y: ny0 + h / 2 })
    const nx = Math.min(Math.max(nx0, workArea.x), workArea.x + workArea.width - w)
    const ny = Math.min(Math.max(ny0, workArea.y), workArea.y + workArea.height - h)
    win.setPosition(nx, ny)
    return true
  })
}
