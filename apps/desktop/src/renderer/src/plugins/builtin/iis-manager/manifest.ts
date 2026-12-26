import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'iis-manager',
  name: 'IIS 管理器',
  description: '部署网站项目、管理应用池与 IIS 环境',
  icon: 'settings',
  category: 'system',
  version: '1.1.0',
  author: '官方',
  platforms: ['win32'],
  capabilities: [
    {
      id: 'iis',
      reason: '读取本机 IIS 状态，部署 / 卸载网站项目与应用程序池，管理功能组件与全局模块（部分操作需管理员授权）',
      methods: ['execScript']
    },
    {
      id: 'file',
      reason: '部署网站项目时选择站点物理路径目录',
      methods: ['openDirectory']
    },
    {
      id: 'shell',
      reason: '部署后在浏览器中打开站点地址',
      methods: ['openExternal', 'openPath']
    }
  ],
  builtin: true,
  alias: ['iis', 'IIS', '应用池', 'web服务器', '网站'],
  resetLabel: '清空日志'
}
