import { CH } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

/**
 * 权限确认弹窗专用通道：发起方是 WindowManager 创建的权限小窗口（meta kind = 'permission'）。
 * 主窗口 / 工具窗口调用会被这里的形态检查拒绝；guard 白名单也会拦截权限窗口的其他通道，
 * 双层防线保证「允许/拒绝」只能来自权限弹窗自身的渲染层。
 */
export function registerPermissionDialogIpc(): void {
  handleInvoke(CH.PERMISSION_GET, (_payload, meta, event) => {
    if (meta.kind !== 'permission') throw new Error('权限确认通道仅限权限窗口调用')
    return getRuntime().windows.permissionGetFor(event.sender.id)
  })

  handleInvoke(CH.PERMISSION_ANSWER, (payload, meta, event) => {
    if (meta.kind !== 'permission') throw new Error('权限确认通道仅限权限窗口调用')
    // 决策只认显式 'allow'；载荷缺失 / 非法一律按「拒绝」兜底，绝不默认允许
    const decision = isRecord(payload) && payload.decision === 'allow' ? 'allow' : 'deny'
    getRuntime().windows.permissionAnswer(event.sender.id, decision)
    return true
  })

  // 内容自适应高度：渲染层渲染完载荷后量出卡片高度上报，主进程把窗口收紧到内容大小
  handleInvoke(CH.PERMISSION_RESIZE, (payload, meta, event) => {
    if (meta.kind !== 'permission') throw new Error('权限确认通道仅限权限窗口调用')
    const height = isRecord(payload) ? Number(payload.height) : NaN
    if (!Number.isFinite(height)) return false
    getRuntime().windows.permissionResize(event.sender.id, height)
    return true
  })

  // 手动拖拽移动：透明窗体上 -webkit-app-region 失效，渲染层按位移增量上报
  handleInvoke(CH.PERMISSION_MOVE, (payload, meta, event) => {
    if (meta.kind !== 'permission') throw new Error('权限确认通道仅限权限窗口调用')
    const dx = isRecord(payload) ? Number(payload.dx) : NaN
    const dy = isRecord(payload) ? Number(payload.dy) : NaN
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false
    getRuntime().windows.permissionMove(event.sender.id, dx, dy)
    return true
  })
}
