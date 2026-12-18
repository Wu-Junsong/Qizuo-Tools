/**
 * MCP（Model Context Protocol）共享契约。
 *
 * 双向语义：
 * - **出站**：插件在 manifest 里声明 `mcp.enabled`，宿主把该插件的能力注册成 MCP 工具，
 *   外部 MCP 客户端（Claude Desktop / Cursor / WorkBuddy 等）可通过 stdio 方式调用；
 * - **入站**：宿主可配置外部 MCP server，插件通过 `ctx.mcp.callTool()` 调用它们的工具。
 *
 * 本文件零依赖，main / preload / renderer / 独立 CLI 通用。
 */

/** JSON Schema 子集（MCP tools/call 的 inputSchema 只需这些关键字） */
export interface JsonSchema {
  type?: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'null'
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  required?: string[]
  description?: string
  enum?: (string | number | boolean)[]
  default?: unknown
}

/** 插件 manifest 中对单个 MCP 工具的声明 */
export interface McpToolDecl {
  /**
   * 工具名，全局唯一。
   * 建议加插件前缀（如 `qizuo-color-convert`），避免不同插件之间撞名。
   * 需匹配 ^[a-z][a-z0-9_-]{1,63}$。
   */
  name: string
  /** 用途说明：会直接展示给 MCP 客户端与模型，写清楚才能被正确调用 */
  description: string
  /** 入参 schema（JSON Schema 子集） */
  inputSchema?: JsonSchema
}

/** 插件的 MCP 支持声明 */
export interface McpDecl {
  /** 是否支持被 MCP 客户端调用；false 表示该插件不参与 MCP */
  enabled: boolean
  /** 暴露的工具清单；enabled=true 时必须至少声明 1 个 */
  tools?: McpToolDecl[]
}

/** MCP 工具的运行时信息（列出时返回） */
export interface McpToolInfo {
  name: string
  description: string
  inputSchema?: JsonSchema
  /** 提供该工具的插件 ID；宿主内置工具为 null */
  pluginId?: string | null
}

/** MCP 工具返回的内容块 */
export interface McpContent {
  type: 'text' | 'image' | 'resource'
  /** type=text 时的文本 */
  text?: string
  /** type=image 时的 base64 数据 */
  data?: string
  mimeType?: string
  /** type=resource 时的资源地址 */
  uri?: string
}

/** MCP 工具调用结果 */
export interface McpToolResult {
  content: McpContent[]
  /** 工具内部出错时置 true（协议层不视为失败） */
  isError?: boolean
  /** 结构化结果（可选） */
  structuredContent?: unknown
}

/** 外部 MCP server 的传输方式（当前仅 stdio） */
export type McpTransport = 'stdio'

/** 外部 MCP server 配置（插件可调用） */
export interface McpServerConfig {
  /** 唯一 ID，^[a-z][a-z0-9-]{2,31}$ */
  id: string
  /** 展示名 */
  name: string
  transport: McpTransport
  /** stdio：可执行文件路径或命令名 */
  command: string
  /** stdio：命令行参数 */
  args: string[]
  /** 附加环境变量 */
  env?: Record<string, string>
  /** 是否启用 */
  enabled: boolean
}

/** 外部 MCP server 的运行状态 */
export interface McpServerState {
  config: McpServerConfig
  status: 'unknown' | 'connecting' | 'ready' | 'error'
  /** 已发现的工具 */
  tools: McpToolInfo[]
  /** 状态为 error 时的原因 */
  error?: string
}

/** 宿主 MCP 服务的整体状态（设置页展示） */
export interface McpStatus {
  /** 宿主是否已完成工具注册 */
  ready: boolean
  /** stdio 入口的命令行提示（客户端配置用） */
  command: string
  args: string[]
  /** 已注册的 MCP 工具总数 */
  toolCount: number
  /** 外部 MCP server 数量 */
  serverCount: number
}

/** 插件调用外部 MCP server 的请求 */
export interface McpCallRequest {
  /** 目标 server 的 ID */
  serverId: string
  /** 目标工具名 */
  tool: string
  /** 工具入参 */
  arguments?: Record<string, unknown>
}

/** 插件侧调用外部 MCP 的能力接口 */
export interface McpApi {
  /** 列出已配置的外部 MCP server（含状态与可用工具） */
  listServers(): Promise<McpServerState[]>
  /** 调用外部 MCP server 的工具 */
  callTool(request: McpCallRequest): Promise<McpToolResult>
}

/** MCP 工具名规范：^[a-z][a-z0-9_-]{1,63}$ */
export const MCP_TOOL_NAME_PATTERN = /^[a-z][a-z0-9_-]{1,63}$/

/** 外部 MCP server ID 规范：与插件 ID 同规则 */
export const MCP_SERVER_ID_PATTERN = /^[a-z][a-z0-9-]{2,31}$/

export function isMcpToolName(value: unknown): value is string {
  return typeof value === 'string' && MCP_TOOL_NAME_PATTERN.test(value)
}

export function isMcpServerId(value: unknown): value is string {
  return typeof value === 'string' && MCP_SERVER_ID_PATTERN.test(value)
}
