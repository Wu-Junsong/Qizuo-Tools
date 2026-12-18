/**
 * 内置插件的 MCP 工具元数据（名称 / 说明 / 入参 schema）。
 *
 * 单一真源：
 * - 渲染层的 manifest 用它声明 `mcp.tools`（插件详情页据此显示「支持 MCP」）；
 * - 主进程与 CLI 用同名注册表挂上实现（`src/mcp/builtin/handlers.ts`）。
 *
 * 只放纯数据，不含任何 Electron / DOM 依赖。
 */

import type { JsonSchema, McpToolDecl } from '@qizuo/plugin-sdk'

export const CRYPTO_MCP_TOOLS: McpToolDecl[] = [
  {
    name: 'qizuo-aes-encrypt',
    description: '用口令对明文做 AES-256-GCM 加密，返回 Base64 密文（QZ1 格式）',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要加密的明文' },
        password: { type: 'string', description: '加密口令' }
      },
      required: ['text', 'password']
    }
  },
  {
    name: 'qizuo-aes-decrypt',
    description: '用口令解密 QZ1 格式的 AES 密文，返回明文',
    inputSchema: {
      type: 'object',
      properties: {
        payload: { type: 'string', description: 'Base64 密文（QZ1 格式）' },
        password: { type: 'string', description: '解密口令' }
      },
      required: ['payload', 'password']
    }
  },
  {
    name: 'qizuo-hash',
    description: '计算文本的 SHA-1 / SHA-256 / SHA-384 / SHA-512 摘要，返回十六进制',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '待摘要的文本' },
        algorithm: {
          type: 'string',
          description: '摘要算法',
          enum: ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']
        }
      },
      required: ['text']
    }
  },
  {
    name: 'qizuo-base64',
    description: 'Base64 编解码（encode 编码，decode 解码）',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '输入文本' },
        mode: { type: 'string', description: 'encode 或 decode', enum: ['encode', 'decode'] }
      },
      required: ['text']
    }
  },
  {
    name: 'qizuo-rsa-encrypt',
    description: '用 RSA-OAEP 公钥（SPKI PEM）加密明文，返回 Base64 密文',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要加密的明文' },
        publicKey: { type: 'string', description: 'SPKI PEM 公钥' }
      },
      required: ['text', 'publicKey']
    }
  },
  {
    name: 'qizuo-rsa-decrypt',
    description: '用 RSA-OAEP 私钥（PKCS8 PEM）解密 Base64 密文，返回明文',
    inputSchema: {
      type: 'object',
      properties: {
        payload: { type: 'string', description: 'Base64 密文' },
        privateKey: { type: 'string', description: 'PKCS8 PEM 私钥' }
      },
      required: ['payload', 'privateKey']
    }
  }
]

export const COLOR_MCP_TOOLS: McpToolDecl[] = [
  {
    name: 'qizuo-color-convert',
    description: '把 HEX 颜色转换成 RGB / HSL，并给出可读前景色',
    inputSchema: {
      type: 'object',
      properties: {
        hex: { type: 'string', description: 'HEX 颜色，如 #4F8BFF' }
      },
      required: ['hex']
    }
  }
]

export const URL_MCP_TOOLS: McpToolDecl[] = [
  {
    name: 'qizuo-url-encode',
    description: 'URL 编码文本（component 走 encodeURIComponent，uri 走 encodeURI）',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '待编码的文本' },
        mode: { type: 'string', description: 'component 或 uri', enum: ['component', 'uri'] }
      },
      required: ['text']
    }
  },
  {
    name: 'qizuo-url-decode',
    description: 'URL 解码文本，遇到非法转义序列会尽量解码并说明原因',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '待解码的文本' },
        mode: { type: 'string', description: 'component 或 uri', enum: ['component', 'uri'] }
      },
      required: ['text']
    }
  },
  {
    name: 'qizuo-url-parse',
    description: '解析 URL，输出协议 / 主机 / 路径 / 查询参数 / 锚点',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '待解析的 URL' }
      },
      required: ['url']
    }
  }
]

export const CRON_MCP_TOOLS: McpToolDecl[] = [
  {
    name: 'qizuo-cron-describe',
    description: '把 Cron 表达式翻译成中文描述，并列出接下来几次执行时间',
    inputSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'Cron 表达式，如 0 9 * * 1-5' },
        count: { type: 'number', description: '返回的执行时间条数（默认 5）' }
      },
      required: ['expression']
    }
  },
  {
    name: 'qizuo-cron-build',
    description: '按频率与时间参数生成标准 5 段 Cron 表达式',
    inputSchema: {
      type: 'object',
      properties: {
        frequency: {
          type: 'string',
          description: 'minute 每分钟 / hour 每小时 / daily 每天 / weekly 每周 / monthly 每月',
          enum: ['minute', 'hour', 'daily', 'weekly', 'monthly']
        },
        interval: { type: 'number', description: '间隔（每 N 分钟 / 每 N 小时），默认 1' },
        minute: { type: 'number', description: '分钟（0~59），默认 0' },
        hour: { type: 'number', description: '小时（0~23），默认 0' },
        weekdays: {
          type: 'array',
          description: '星期几（0=周日 … 6=周六），仅 weekly 生效',
          items: { type: 'number' }
        },
        dayOfMonth: { type: 'number', description: '每月第几天（1~31），仅 monthly 生效' }
      },
      required: ['frequency']
    }
  }
]

/** 工具名 → 元数据（内置实现按名索引） */export const BUILTIN_MCP_TOOL_META: Record<string, McpToolDecl> = {
  ...Object.fromEntries(CRYPTO_MCP_TOOLS.map((t) => [t.name, t])),
  ...Object.fromEntries(COLOR_MCP_TOOLS.map((t) => [t.name, t])),
  ...Object.fromEntries(URL_MCP_TOOLS.map((t) => [t.name, t])),
  ...Object.fromEntries(CRON_MCP_TOOLS.map((t) => [t.name, t]))
}

/** 内置插件 ID → 其声明的 MCP 工具 */
export const BUILTIN_MCP_TOOLS_BY_PLUGIN: Record<string, McpToolDecl[]> = {
  'crypto-box': CRYPTO_MCP_TOOLS,
  'color-picker': COLOR_MCP_TOOLS,
  'url-codec': URL_MCP_TOOLS,
  'cron-builder': CRON_MCP_TOOLS
}

/** 取某个插件在 manifest 中应写入的 mcp 声明 */
export function builtinMcpDecl(pluginId: string): { enabled: boolean; tools: McpToolDecl[] } | undefined {
  const tools = BUILTIN_MCP_TOOLS_BY_PLUGIN[pluginId]
  if (!tools) return undefined
  return { enabled: true, tools }
}

export type { JsonSchema }
