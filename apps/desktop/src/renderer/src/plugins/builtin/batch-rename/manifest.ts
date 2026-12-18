import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'batch-rename',
  name: '批量重命名',
  description: '按规则批量重命名文件夹内文件',
  icon: 'type',
  category: 'system',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    {
      id: 'file',
      reason: '读取文件夹内容并按规则重命名其中的文件',
      methods: ['openDirectory', 'listDirectory', 'rename']
    }
  ],
  builtin: true,
  alias: ['重命名', 'rename', '改名', '批量', '文件'],
  resetLabel: '清空规则'
}
