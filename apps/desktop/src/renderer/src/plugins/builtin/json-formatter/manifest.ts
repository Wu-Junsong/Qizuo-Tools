import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'json-formatter',
  name: 'JSON 格式化',
  description: '格式化、压缩与校验 JSON',
  icon: 'braces',
  category: 'dev',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    {
      id: 'file',
      reason: '加载本地 JSON 文件与导出格式化结果',
      methods: ['openFile', 'saveFile']
    }
  ],
  builtin: true,
  alias: ['json', 'geshihua', '美化', '格式化'],
  resetLabel: '清空输入',
  standaloneWindow: true
}
