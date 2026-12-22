import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'desktop-calendar',
  name: '桌面日历',
  description: '把日历钉在桌面图标层上，随时增删某天的日程',
  icon: 'calendar',
  category: 'system',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  // 走 CALENDAR_* 专用通道（不走能力权限模型），无需声明能力
  capabilities: [],
  builtin: true,
  alias: ['桌面日历', '日历', 'calendar'],
  // 内容区锁定为可用高度，日历四视图在插件内部自行滚动（与挂件一致的空间模型）
  layout: 'fill'
}
