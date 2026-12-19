import type { ToolManifest } from '@qizuo/plugin-sdk'
import { COLOR_MCP_TOOLS } from '@shared/mcp/builtin-tools'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'color-picker',
  name: '颜色汲取',
  description: '屏幕取色，调色板长期保存',
  icon: 'palette',
  category: 'media',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    { id: 'screenColor', reason: '抓取屏幕画面并在全屏覆盖层上放大镜取色（取色前会先隐藏本应用窗口）' },
    { id: 'storage', reason: '把收藏的颜色与最近取色长期保存在本地' }
  ],
  builtin: true,
  alias: ['color', '取色', '颜色', '吸色', 'palette', 'eyedropper'],
  // 声明支持 MCP：外部 MCP 客户端可调用颜色格式转换
  mcp: { enabled: true, tools: COLOR_MCP_TOOLS },
  resetLabel: '清空调色板'
}
