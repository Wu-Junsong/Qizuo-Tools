import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'data-backup',
  name: '数据备份',
  description: '把文件夹压缩备份到目标目录的日期子文件夹',
  icon: 'save',
  category: 'system',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    {
      id: 'file',
      reason: '选择源文件夹与备份目标位置，创建日期子文件夹并定位备份结果',
      methods: ['selectPaths', 'openDirectory', 'ensureDirectory', 'listDirectory', 'revealInFolder']
    },
    {
      id: 'process',
      reason: '使用应用内置的 7-Zip（7z.exe）完成压缩，无需本机安装',
      methods: ['exec', 'which', 'progress', 'cancel']
    }
  ],
  builtin: true,
  alias: ['备份', '数据备份', 'backup', '压缩备份', '快照'],
  resetLabel: '清空结果'
}
