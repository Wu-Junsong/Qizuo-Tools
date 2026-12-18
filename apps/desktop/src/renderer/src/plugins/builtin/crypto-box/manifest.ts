import type { ToolManifest } from '@qizuo/plugin-sdk'
import { CRYPTO_MCP_TOOLS } from '@shared/mcp/builtin-tools'

export const manifest: ToolManifest = {
  schemaVersion: 1,
  id: 'crypto-box',
  name: '加密解密',
  description: 'AES 对称、RSA 非对称、摘要与编解码',
  icon: 'lock',
  category: 'dev',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [{ id: 'storage', reason: '保存生成的 RSA 密钥对，方便下次直接使用' }],
  builtin: true,
  alias: ['aes', 'rsa', '加密', '解密', 'cipher', 'crypto', 'hash', 'md5'],
  // 声明支持 MCP：外部 MCP 客户端可直接调用本插件的加解密能力
  mcp: { enabled: true, tools: CRYPTO_MCP_TOOLS },
  resetLabel: '清空输入'
}
