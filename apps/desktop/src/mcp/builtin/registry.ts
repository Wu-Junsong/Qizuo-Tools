/**
 * 内置插件的 MCP 注册表（静态表）。
 *
 * 为什么不直接读 `BUILTIN_MANIFESTS`：那份清单用 `import.meta.glob` 汇总渲染层 manifest，
 * 打包给纯 Node 的 stdio CLI 时不可用；这里改用共享常量显式登记，
 * 并由单测断言「静态表」与「各插件 manifest」声明完全一致，杜绝两边漂移。
 */

import type { McpDecl, McpToolDecl } from '@qizuo/plugin-sdk'
import {
  COLOR_MCP_TOOLS,
  CRON_MCP_TOOLS,
  CRYPTO_MCP_TOOLS,
  URL_MCP_TOOLS
} from '@shared/mcp/builtin-tools'

export interface BuiltinMcpPlugin {
  pluginId: string
  pluginName: string
  decl: McpDecl
}

export const BUILTIN_MCP_PLUGINS: BuiltinMcpPlugin[] = [
  {
    pluginId: 'crypto-box',
    pluginName: '加密解密',
    decl: { enabled: true, tools: CRYPTO_MCP_TOOLS }
  },
  {
    pluginId: 'color-picker',
    pluginName: '颜色汲取',
    decl: { enabled: true, tools: COLOR_MCP_TOOLS }
  },
  {
    pluginId: 'url-codec',
    pluginName: 'URL 编解码',
    decl: { enabled: true, tools: URL_MCP_TOOLS }
  },
  {
    pluginId: 'cron-builder',
    pluginName: 'Cron 生成器',
    decl: { enabled: true, tools: CRON_MCP_TOOLS }
  }
]

/** 取某个内置插件的 MCP 声明 */
export function builtinMcpDeclOf(pluginId: string): McpDecl | undefined {
  return BUILTIN_MCP_PLUGINS.find((p) => p.pluginId === pluginId)?.decl
}

/** 内置插件声明的工具名清单（用于一致性自检） */
export function builtinDeclaredToolNames(): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const plugin of BUILTIN_MCP_PLUGINS) {
    out[plugin.pluginId] = (plugin.decl.tools ?? []).map((t: McpToolDecl) => t.name)
  }
  return out
}
