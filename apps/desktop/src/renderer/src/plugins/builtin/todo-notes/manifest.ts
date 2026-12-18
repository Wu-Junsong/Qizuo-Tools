import type { ToolManifest } from '@qizuo/plugin-sdk'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'todo-notes',
  name: '待办便签',
  description: '随手记录待办事项',
  icon: 'list-todo',
  category: 'system',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [{ id: 'storage', reason: '把待办事项保存在本地数据库中' }],
  builtin: true,
  alias: ['todo', 'note', '便签', '待办', 'daiban'],
  resetLabel: '清空已完成'
}
