import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'lan-transfer',
  name: '局域网传文件',
  description: '共享文件给局域网设备，或直传给其他工具箱',
  icon: 'upload',
  category: 'system',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    { id: 'lan', reason: '开启局域网共享服务、发现其他设备并直传文件' },
    {
      id: 'file',
      reason: '选择要共享 / 发送的文件，选择接收目录并定位收到的文件',
      methods: ['selectPaths', 'openDirectory', 'revealInFolder']
    },
    { id: 'clipboard', reason: '复制共享链接与连接码' }
  ],
  builtin: true,
  alias: ['传文件', '共享', '直传', '局域网', '文件传输', 'lan', 'airdrop'],
  resetLabel: '停止共享'
}
