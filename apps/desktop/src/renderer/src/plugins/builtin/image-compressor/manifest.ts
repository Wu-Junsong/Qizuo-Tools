import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'image-compressor',
  name: '图片压缩',
  description: '批量压缩与格式转换',
  icon: 'image',
  category: 'media',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    { id: 'file', reason: '选择本地图片并保存压缩后的图片' },
    { id: 'image', reason: '在本地解码并重新编码图片' },
    { id: 'notification', reason: '批量压缩完成后通知你' }
  ],
  builtin: true,
  alias: ['image', 'compress', '压缩', '图片', 'yashuo'],
  resetLabel: '清空列表',
  standaloneWindow: true
}
