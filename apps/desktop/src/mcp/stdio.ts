/**
 * MCP 的 stdio 传输：JSON-RPC 消息按行分隔，经 stdin/stdout 收发。
 *
 * 约定（与 MCP 官方 stdio transport 一致）：
 * - 每条消息一行 JSON，不带换行符；
 * - stdout **只能**输出协议消息，任何日志都必须走 stderr；
 * - 收到无法解析的行时返回 PARSE_ERROR 响应，但不中断连接。
 */

import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import type { McpServer } from './server'
import { encodeJsonRpcMessage, JSONRPC_VERSION } from './protocol'

export interface StdioServerOptions {
  server: McpServer
  input?: Readable
  output?: Writable
  /** 协议层异常回调（日志必须走 stderr） */
  onError?: (err: unknown) => void
  /** 收到一条请求后调用（用于统计） */
  onMessage?: () => void
}

export interface StdioServerHandle {
  /** 停止读取并释放监听器 */
  close(): void
  /**
   * 主动向客户端推送一条通知（如 `notifications/tools/list_changed`）。
   *
   * 通知与响应一样写 stdout，客户端按行解析 JSON-RPC。
   */
  notify(method: string, params?: unknown): Promise<void>
}

/** 启动 stdio 传输；返回句柄便于测试与优雅退出 */
export function startStdioServer(opts: StdioServerOptions): StdioServerHandle {
  const input = opts.input ?? process.stdin
  const output = opts.output ?? process.stdout

  const rl = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })

  // 串行处理，避免并发写 stdout 造成消息交错
  let chain: Promise<void> = Promise.resolve()

  rl.on('line', (line: string) => {
    const trimmed = line.trim()
    if (!trimmed) return
    chain = chain
      .then(async () => {
        opts.onMessage?.()
        const response = await opts.server.handleLine(trimmed)
        if (response === null) return
        await writeLine(output, response)
      })
      .catch((err) => {
        opts.onError?.(err)
      })
  })

  rl.on('close', () => {
    opts.onError?.(new Error('stdin 已关闭，MCP 会话结束'))
  })

  return {
    close(): void {
      rl.close()
    },
    async notify(method: string, params?: unknown): Promise<void> {
      const message = {
        jsonrpc: JSONRPC_VERSION,
        method,
        ...(params !== undefined ? { params } : {})
      }
      // 挂到同一条串行链上，避免与响应交错
      chain = chain
        .then(() => writeLine(output, encodeJsonRpcMessage(message)))
        .catch((err) => {
          opts.onError?.(err)
        })
      await chain
    }
  }
}

/** 写入一行并等待背压处理完毕 */
export function writeLine(output: Writable, text: string): Promise<void> {
  return new Promise((resolve) => {
    output.write(`${text}\n`, () => resolve())
  })
}
