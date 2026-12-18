import type { ToolManifest } from '@qizuo/plugin-sdk'
import { CRON_MCP_TOOLS } from '@shared/mcp/builtin-tools'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'cron-builder',
  name: 'Cron 生成器',
  description: '可视化生成并解析 Cron 表达式',
  icon: 'clock',
  category: 'dev',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [],
  builtin: true,
  alias: ['cron', '定时', '表达式', 'schedule', 'quartz'],
  // 声明支持 MCP：外部 MCP 客户端可直接调用本插件的表达式能力
  mcp: { enabled: true, tools: CRON_MCP_TOOLS },
  resetLabel: '清空输入'
}
