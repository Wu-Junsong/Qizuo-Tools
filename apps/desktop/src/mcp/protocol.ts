/**
 * MCP 协议基础：JSON-RPC 2.0 编解码 + MCP 方法常量 + 类型。
 *
 * 零依赖、零 Electron 依赖——同一份代码既跑在 Electron 主进程，也跑在纯 Node 的 stdio CLI 里。
 */

export const JSONRPC_VERSION = '2.0' as const

/** 本实现支持的 MCP 协议版本（客户端请求的版本不被支持时回落到这个版本） */
export const MCP_PROTOCOL_VERSION = '2024-11-05' as const

/** 已知的 MCP 协议版本集合：客户端请求其中之一就原样回传 */
export const KNOWN_PROTOCOL_VERSIONS: readonly string[] = [
  '2024-11-05',
  '2025-03-26',
  '2025-06-18'
]

/** JSON-RPC 标准错误码 */
export const JSONRPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603
} as const

export interface JsonRpcRequest {
  jsonrpc: typeof JSONRPC_VERSION
  id: string | number
  method: string
  params?: unknown
}

export interface JsonRpcNotification {
  jsonrpc: typeof JSONRPC_VERSION
  method: string
  params?: unknown
}

export interface JsonRpcErrorBody {
  code: number
  message: string
  data?: unknown
}

export interface JsonRpcResponse {
  jsonrpc: typeof JSONRPC_VERSION
  id: string | number
  result?: unknown
  error?: JsonRpcErrorBody
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse

/** MCP 方法名 */
export const MCP_METHODS = {
  INITIALIZE: 'initialize',
  INITIALIZED: 'notifications/initialized',
  PING: 'ping',
  TOOLS_LIST: 'tools/list',
  TOOLS_CALL: 'tools/call',
  /** 服务端 → 客户端：工具清单已变化，客户端应重新调用 tools/list */
  TOOLS_LIST_CHANGED: 'notifications/tools/list_changed'
} as const

/** MCP 内容块 */
export interface McpTextContent {
  type: 'text'
  text: string
}

export interface McpImageContent {
  type: 'image'
  data: string
  mimeType: string
}

export interface McpResourceContent {
  type: 'resource'
  uri: string
  mimeType?: string
  text?: string
}

export type McpContent = McpTextContent | McpImageContent | McpResourceContent

/** tools/call 的返回体 */
export interface McpCallToolResult {
  content: McpContent[]
  isError?: boolean
  structuredContent?: unknown
}

export interface McpInitializeResult {
  protocolVersion: string
  capabilities: { tools: { listChanged: boolean } }
  serverInfo: { name: string; version: string }
}

/** 判断一条消息是否为「需要响应」的请求 */
export function isJsonRpcRequest(msg: JsonRpcMessage): msg is JsonRpcRequest {
  return 'method' in msg && 'id' in msg && msg.id !== undefined && msg.id !== null
}

export function isJsonRpcNotification(msg: JsonRpcMessage): msg is JsonRpcNotification {
  return 'method' in msg && (!('id' in msg) || msg.id === undefined || msg.id === null)
}

/** 解析一行 JSON 文本为 JSON-RPC 消息；非法则抛错（调用方转成 PARSE_ERROR 响应） */
export function parseJsonRpcMessage(line: string): JsonRpcMessage {
  const raw = JSON.parse(line) as unknown
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('JSON-RPC 消息必须是对象')
  }
  const obj = raw as Record<string, unknown>
  if (obj.jsonrpc !== JSONRPC_VERSION) {
    throw new Error(`不支持的 jsonrpc 版本：${String(obj.jsonrpc)}`)
  }
  if (typeof obj.method !== 'string' && typeof obj.result !== 'object' && typeof obj.error !== 'object') {
    throw new Error('JSON-RPC 消息缺少 method / result / error')
  }
  return raw as JsonRpcMessage
}

/** 序列化为一行 JSON（JSON-RPC over stdio 用换行分隔） */
export function encodeJsonRpcMessage(msg: JsonRpcMessage): string {
  return JSON.stringify(msg)
}

export function jsonRpcSuccess(id: string | number, result: unknown): JsonRpcResponse {
  return { jsonrpc: JSONRPC_VERSION, id, result }
}

export function jsonRpcFailure(id: string | number, code: number, message: string, data?: unknown): JsonRpcResponse {
  return { jsonrpc: JSONRPC_VERSION, id, error: { code, message, ...(data !== undefined ? { data } : {}) } }
}

/** 把文本包装成 MCP 内容块 */
export function textContent(text: string): McpTextContent {
  return { type: 'text', text }
}
