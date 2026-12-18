import type { ToolManifest } from '@qizuo/plugin-sdk'
import { URL_MCP_TOOLS } from '@shared/mcp/builtin-tools'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'url-codec',
  name: 'URL 编解码',
  description: 'URL 编码解码与参数拆解',
  icon: 'code',
  category: 'dev',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [],
  builtin: true,
  alias: ['url', 'encode', 'decode', '编码', '解码', '链接', 'percent'],
  // 声明支持 MCP：外部 MCP 客户端可直接调用本插件的编解码能力
  mcp: { enabled: true, tools: URL_MCP_TOOLS },
  resetLabel: '清空输入'
}
