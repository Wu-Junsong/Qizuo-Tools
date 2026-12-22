import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'zip-tool',
  name: '文件压缩',
  description: '用 7-Zip 压缩、解压与查看压缩包',
  icon: 'boxes',
  category: 'system',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    {
      id: 'file',
      reason: '选择要压缩的文件与保存位置',
      methods: ['selectPaths', 'openDirectory', 'chooseSavePath']
    },
    {
      id: 'process',
      reason: '使用应用内置的 7-Zip（7z.exe）完成压缩与解压，无需本机安装',
      methods: ['exec', 'which', 'progress', 'cancel']
    }
  ],
  builtin: true,
  alias: ['压缩', '解压', 'zip', '7z', 'rar', '归档', 'archive'],
  resetLabel: '清空日志'
}
