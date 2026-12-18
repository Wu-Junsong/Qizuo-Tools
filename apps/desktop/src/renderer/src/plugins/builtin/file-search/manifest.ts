import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'file-search',
  name: '文件快查',
  description: '用 Everything 秒级检索本机文件',
  icon: 'search',
  category: 'system',
  version: '1.1.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    {
      id: 'everything',
      reason: '通过官方 SDK 查询本机 Everything 文件索引',
      methods: ['query']
    },
    {
      id: 'process',
      reason: '调用 Everything 的 ES 命令行工具（es.exe）执行检索',
      methods: ['exec', 'which']
    },
    {
      id: 'localHttp',
      reason: '访问本机 Everything 的 HTTP 服务器接口（仅回环地址）',
      methods: ['request']
    },
    {
      id: 'file',
      reason: '在资源管理器中定位查找到的文件',
      methods: ['revealInFolder']
    }
  ],
  builtin: true,
  alias: ['everything', '搜索', '查找', '文件搜索', 'search', 'es'],
  resetLabel: '清空结果'
}
