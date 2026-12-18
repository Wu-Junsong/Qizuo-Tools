/**
 * MCP 服务端核心：工具注册、列举、调用，以及 JSON-RPC 消息分发。
 *
 * 与传输层解耦——stdio / HTTP / 测试直连都用同一个 McpServer 实例。
 */

import {
  JSONRPC_ERRORS,
  JSONRPC_VERSION,
  KNOWN_PROTOCOL_VERSIONS,
  MCP_METHODS,
  MCP_PROTOCOL_VERSION,
  encodeJsonRpcMessage,
  isJsonRpcNotification,
  isJsonRpcRequest,
  jsonRpcFailure,
  jsonRpcSuccess,
  parseJsonRpcMessage,
  type JsonRpcMessage,
  type JsonRpcResponse,
  type McpCallToolResult,
  type McpContent,
  type McpInitializeResult
} from './protocol'

export type McpToolHandler = (
  args: Record<string, unknown>,
  ctx?: unknown
) => Promise<McpCallToolResult | McpToolResultLike> | McpCallToolResult | McpToolResultLike

/** 插件处理器允许返回的简化结果：只给字符串或内容块数组 */
export type McpToolResultLike = string | McpContent[] | { content: McpContent[]; isError?: boolean }

export interface McpToolDefinition {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
  handler: McpToolHandler
  /** 归属插件 ID（宿主内置工具为 null），仅用于展示与去重提示 */
  pluginId?: string | null
}

export interface McpToolEntry {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
  pluginId?: string | null
}

export interface McpServerOptions {
  name: string
  version: string
  /** 工具被调用时的钩子（审计 / 日志） */
  onToolCall?: (name: string, args: Record<string, unknown>) => void
  /** 工具执行出错时的钩子 */
  onError?: (scope: string, err: unknown) => void
  /**
   * 工具清单刷新钩子。
   *
   * 在处理 `tools/list` 之前调用，用于让「插件启停」这类运行时变更
   * 立刻反映到工具清单上（stdio 服务是长驻进程，不能只在启动时读一次）。
   * 抛错不影响主流程，仍按当前已注册的清单返回。
   */
  refreshTools?: () => void | Promise<void>
  /**
   * 工具清单变化时的钩子。
   *
   * 只在「清单真的变了」时触发（状态没变会被 refreshTools 的短路拦掉），
   * 由调用方决定是否给客户端推送 `notifications/tools/list_changed`。
   */
  onListChanged?: (toolCount: number) => void
}

function normalizeResult(result: McpToolResultLike | McpCallToolResult): McpCallToolResult {
  if (typeof result === 'string') return { content: [{ type: 'text', text: result }] }
  if (Array.isArray(result)) return { content: result }
  return { content: result.content, ...(result.isError ? { isError: true } : {}) }
}

export class McpServer {
  private readonly tools = new Map<string, McpToolDefinition>()
  private readonly options: McpServerOptions

  constructor(options: McpServerOptions) {
    this.options = options
  }

  /** 注册工具；同名冲突抛错（避免插件之间互相覆盖） */
  registerTool(def: McpToolDefinition): void {
    if (this.tools.has(def.name)) {
      throw new Error(`MCP 工具名冲突：${def.name}`)
    }
    this.tools.set(def.name, def)
  }

  unregisterTool(name: string): void {
    this.tools.delete(name)
  }

  /** 清空全部工具（插件启停后重建注册表时用） */
  clearTools(): void {
    this.tools.clear()
  }

  /**
   * 用一份新的工具清单整体替换注册表。
   * 清单内容没变时不做任何事（避免重复触发变更通知）；
   * 变了则替换并触发 `onListChanged`。
   */
  replaceTools(defs: McpToolDefinition[]): boolean {
    const before = this.listTools()
    const after = defs.map((d) => ({
      name: d.name,
      description: d.description,
      ...(d.inputSchema ? { inputSchema: d.inputSchema } : {}),
      pluginId: d.pluginId ?? null
    }))
    if (JSON.stringify(before) === JSON.stringify(after)) return false

    this.tools.clear()
    for (const def of defs) {
      try {
        this.registerTool(def)
      } catch (err) {
        this.options.onError?.('replaceTools', err)
      }
    }
    this.options.onListChanged?.(this.tools.size)
    return true
  }

  hasTool(name: string): boolean {
    return this.tools.has(name)
  }

  listTools(): McpToolEntry[] {
    return [...this.tools.values()].map((t) => ({
      name: t.name,
      description: t.description,
      ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}),
      pluginId: t.pluginId ?? null
    }))
  }

  /** 调用工具；未知工具抛 Error（由上层转成 JSON-RPC 错误） */
  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallToolResult> {
    const tool = this.tools.get(name)
    if (!tool) throw new Error(`未找到 MCP 工具：${name}`)
    try {
      this.options.onToolCall?.(name, args)
    } catch (err) {
      this.options.onError?.('onToolCall', err)
    }
    try {
      const raw = await tool.handler(args ?? {})
      return normalizeResult(raw)
    } catch (err) {
      this.options.onError?.(`tool:${name}`, err)
      // 工具内部错误按 MCP 约定返回 isError 结果，而不是协议级错误
      const message = err instanceof Error ? err.message : String(err)
      return { content: [{ type: 'text', text: message }], isError: true }
    }
  }

  /**
   * 处理一条 JSON-RPC 消息。
   * 返回 null 表示这是通知（notifications/*），无需响应。
   */
  async handleMessage(message: JsonRpcMessage): Promise<JsonRpcResponse | null> {
    if (!isJsonRpcRequest(message)) {
      if (isJsonRpcNotification(message)) {
        if (message.method === MCP_METHODS.INITIALIZED) return null
        return null
      }
      return null
    }

    const { id, method, params } = message
    switch (method) {
      case MCP_METHODS.INITIALIZE:
        return jsonRpcSuccess(id, this.initialize(params))
      case MCP_METHODS.PING:
        return jsonRpcSuccess(id, {})
      case MCP_METHODS.TOOLS_LIST:
        await this.refreshRegistry()
        return jsonRpcSuccess(id, { tools: this.listTools() })
      case MCP_METHODS.TOOLS_CALL:
        await this.refreshRegistry()
        return this.handleToolCall(id, params)
      default:
        return jsonRpcFailure(id, JSONRPC_ERRORS.METHOD_NOT_FOUND, `不支持的方法：${method}`)
    }
  }

  /** 调用刷新钩子；失败时记录日志但不打断请求 */
  private async refreshRegistry(): Promise<void> {
    if (!this.options.refreshTools) return
    try {
      await this.options.refreshTools()
    } catch (err) {
      this.options.onError?.('refreshTools', err)
    }
  }

  private initialize(params: unknown): McpInitializeResult {
    const requested = readString(params, 'protocolVersion')
    const protocolVersion =
      requested && KNOWN_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSION
    return {
      protocolVersion,
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: this.options.name, version: this.options.version }
    }
  }

  private async handleToolCall(id: string | number, params: unknown): Promise<JsonRpcResponse> {
    const name = readString(params, 'name')
    if (!name) {
      return jsonRpcFailure(id, JSONRPC_ERRORS.INVALID_PARAMS, 'tools/call 缺少 name 参数')
    }
    if (!this.tools.has(name)) {
      return jsonRpcFailure(id, JSONRPC_ERRORS.INVALID_PARAMS, `未找到 MCP 工具：${name}`)
    }
    const args = readRecord(params, 'arguments') ?? {}
    const result = await this.callTool(name, args)
    return jsonRpcSuccess(id, result)
  }

  /** 便捷方法：直接处理一行 JSON 文本，返回应写回的响应行（通知返回 null） */
  async handleLine(line: string): Promise<string | null> {
    let message: JsonRpcMessage
    try {
      message = parseJsonRpcMessage(line)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return encodeJsonRpcMessage(
        jsonRpcFailure(null as unknown as string | number, JSONRPC_ERRORS.PARSE_ERROR, message)
      )
    }
    const response = await this.handleMessage(message)
    return response ? encodeJsonRpcMessage(response) : null
  }
}

function readString(params: unknown, key: string): string | null {
  if (typeof params !== 'object' || params === null) return null
  const value = (params as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : null
}

function readRecord(params: unknown, key: string): Record<string, unknown> | null {
  if (typeof params !== 'object' || params === null) return null
  const value = (params as Record<string, unknown>)[key]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

export { JSONRPC_VERSION }
