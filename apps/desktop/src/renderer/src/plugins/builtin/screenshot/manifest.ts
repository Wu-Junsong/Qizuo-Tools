import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'screenshot',
  name: '截图',
  description: '截取屏幕，框选区域后保存或复制',
  icon: 'image',
  category: 'media',
  version: '1.1.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    { id: 'screenColor', reason: '抓取屏幕画面并在全屏覆盖层上框选截图区域（截图前会先隐藏本应用窗口）' },
    { id: 'clipboard', reason: '把截图图片复制到系统剪贴板' },
    { id: 'file', reason: '把截图保存为本地 PNG 文件' }
  ],
  builtin: true,
  alias: ['截屏', '截图工具', 'screenshot', 'capture', 'snapshot', 'shot'],
  resetLabel: '清空截图'
}
