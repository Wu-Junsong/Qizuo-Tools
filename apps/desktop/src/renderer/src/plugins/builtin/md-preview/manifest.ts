import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'md-preview',
  name: 'Markdown 预览',
  description: '预览、编辑并保存本地 Markdown 文档',
  icon: 'markdown',
  category: 'text',
  version: '1.1.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    {
      id: 'file',
      reason: '打开本地 Markdown 文件，并把修改后的内容保存回原文件',
      methods: ['openFile', 'saveFile', 'writeFile']
    }
  ],
  builtin: true,
  alias: ['md', 'markdown', '预览', '文档', 'readme', '编辑'],
  layout: 'fill',
  resetLabel: '关闭文档'
}
