/**
 * MCP 客户端：连接外部 MCP server（当前仅 stdio 传输）并调用其工具。
 *
 * 用于「插件调用外部 MCP」这条链路：宿主按配置拉起外部 MCP server 进程，
 * 再把插件的调用请求转发过去。
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface, type Interface } from 'node:readline'
import {
  JSONRPC_ERRORS,
  MCP_METHODS,
  encodeJsonRpcMessage,
  isJsonRpcRequest,
  parseJsonRpcMessage,
  type JsonRpcMessage,
  type JsonRpcResponse,
  type McpCallToolResult
} from './protocol'

export interface McpClientOptions {
  /** 可执行命令 */
  command: string
  /** 命令行参数 */
  args?: string[]
  /** 附加环境变量（与继承环境合并） */
  env?: Record<string, string>
  /** 工作目录 */
  cwd?: string
  /** 单次请求超时（毫秒，默认 30s） */
  timeoutMs?: number
}

export interface McpClientTool {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

export class McpClientError extends Error {
  constructor(
    message: string,
    readonly code: number = JSONRPC_ERRORS.INTERNAL_ERROR
  ) {
    super(message)
    this.name = 'McpClientError'
  }
}

export class McpClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private reader: Interface | null = null
  private readonly pending = new Map<string | number, Pending>()
  private nextId = 1
  private readonly timeoutMs: number
  private stderrTail = ''

  private constructor(private readonly options: McpClientOptions) {
    this.timeoutMs = options.timeoutMs ?? 30_000
  }

  /** 拉起外部进程并完成 initialize 握手 */
  static async connect(options: McpClientOptions): Promise<McpClient> {
    const client = new McpClient(options)
    await client.start()
    return client
  }

  private async start(): Promise<void> {
    const { command, args = [], env, cwd } = this.options
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...(env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
    this.child = child

    child.on('error', (err) => this.failAll(`MCP server 启动失败：${err.message}`))
    child.on('exit', (code, signal) => {
      this.failAll(`MCP server 已退出（code=${code ?? 'null'} signal=${signal ?? 'null'}）`)
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-2000)
    })

    this.reader = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY })
    this.reader.on('line', (line: string) => {
      const trimmed = line.trim()
      if (!trimmed) return
      void this.dispatch(trimmed)
    })

    const init = await this.request(MCP_METHODS.INITIALIZE, {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'qizuo-toolbox', version: '0.1.0' }
    })
    void init
    this.notify(MCP_METHODS.INITIALIZED, {})
  }

  private async dispatch(line: string): Promise<void> {
    let message: JsonRpcMessage
    try {
      message = parseJsonRpcMessage(line)
    } catch {
      return // 忽略无法解析的行（外部 server 可能输出非协议内容）
    }
    if (!('id' in message) || message.id === undefined || message.id === null) return
    const response = message as JsonRpcResponse
    const pending = this.pending.get(response.id)
    if (!pending) return
    this.pending.delete(response.id)
    clearTimeout(pending.timer)
    if (response.error) {
      pending.reject(new McpClientError(response.error.message, response.error.code))
    } else {
      pending.resolve(response.result)
    }
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const child = this.child
    if (!child || child.killed) return Promise.reject(new McpClientError('MCP server 未运行'))
    const id = this.nextId++
    const payload = encodeJsonRpcMessage({ jsonrpc: '2.0', id, method, params })
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new McpClientError(`MCP 请求超时：${method}（${this.timeoutMs}ms）`))
      }, this.timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      child.stdin.write(`${payload}\n`, (err) => {
        if (!err) return
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new McpClientError(`写入 MCP server 失败：${err.message}`))
      })
    })
  }

  private notify(method: string, params: unknown): void {
    const child = this.child
    if (!child || child.killed) return
    child.stdin.write(`${encodeJsonRpcMessage({ jsonrpc: '2.0', method, params })}\n`)
  }

  private failAll(reason: string): void {
    for (const [id, pending] of [...this.pending.entries()]) {
      clearTimeout(pending.timer)
      this.pending.delete(id)
      pending.reject(new McpClientError(reason))
    }
  }

  /** 列出外部 server 提供的工具 */
  async listTools(): Promise<McpClientTool[]> {
    const result = (await this.request(MCP_METHODS.TOOLS_LIST, {})) as {
      tools?: McpClientTool[]
    }
    return Array.isArray(result?.tools) ? result.tools : []
  }

  /** 调用外部 server 的工具 */
  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallToolResult> {
    const result = (await this.request(MCP_METHODS.TOOLS_CALL, { name, arguments: args })) as
      | McpCallToolResult
      | undefined
    return result ?? { content: [] }
  }

  /** 最近的 stderr 输出（连接失败时给用户看） */
  get stderr(): string {
    return this.stderrTail
  }

  /** 子进程是否仍在运行 */
  get isRunning(): boolean {
    return this.child !== null && !this.child.killed && this.child.exitCode === null
  }

  async close(): Promise<void> {
    this.failAll('MCP 连接已关闭')
    this.reader?.close()
    this.reader = null
    const child = this.child
    this.child = null
    if (!child || child.killed) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 2000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      try {
        child.stdin.end()
      } catch {
        // 忽略
      }
      child.kill()
    })
  }
}

export { isJsonRpcRequest }
