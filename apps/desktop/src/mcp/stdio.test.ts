import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { startStdioServer } from './stdio'
import { McpServer } from './server'
import { MCP_METHODS } from './protocol'

/** 启动一个 stdio 服务端（用内存流代替进程 stdin/stdout） */
function makeServer(): {
  server: McpServer
  input: PassThrough
  output: PassThrough
  handle: ReturnType<typeof startStdioServer>
} {
  const server = new McpServer({ name: 'test', version: '1.0.0' })
  const input = new PassThrough()
  const output = new PassThrough()
  const handle = startStdioServer({ server, input, output })
  return { server, input, output, handle }
}

/** 收集输出流里的所有行 */
function collectLines(output: PassThrough): string[] {
  const lines: string[] = []
  let buf = ''
  output.setEncoding('utf8')
  output.on('data', (chunk: string) => {
    buf += chunk
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      lines.push(buf.slice(0, i))
      buf = buf.slice(i + 1)
    }
  })
  return lines
}

describe('stdio 传输', () => {
  it('请求会得到响应', async () => {
    const { server, input, output, handle } = makeServer()
    const lines = collectLines(output)
    server.registerTool({ name: 'a-tool', description: '工具', handler: async () => 'ok' })

    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: MCP_METHODS.TOOLS_LIST }) + '\n')
    await new Promise((r) => setTimeout(r, 30))

    expect(lines).toHaveLength(1)
    const msg = JSON.parse(lines[0]) as { id: number; result: { tools: { name: string }[] } }
    expect(msg.id).toBe(1)
    expect(msg.result.tools[0]?.name).toBe('a-tool')
    handle.close()
  })

  it('notify 主动推送通知（无 id）', async () => {
    const { input, output, handle } = makeServer()
    const lines = collectLines(output)

    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: MCP_METHODS.INITIALIZE }) + '\n')
    await new Promise((r) => setTimeout(r, 20))
    await handle.notify(MCP_METHODS.TOOLS_LIST_CHANGED)
    await new Promise((r) => setTimeout(r, 20))

    expect(lines).toHaveLength(2)
    const notification = JSON.parse(lines[1]) as { jsonrpc: string; method: string; id?: unknown }
    expect(notification.method).toBe(MCP_METHODS.TOOLS_LIST_CHANGED)
    expect(notification.jsonrpc).toBe('2.0')
    expect(notification.id).toBeUndefined()
    handle.close()
  })

  it('通知与响应不会交错', async () => {
    const { server, input, output, handle } = makeServer()
    const lines = collectLines(output)
    server.registerTool({ name: 'a-tool', description: '工具', handler: async () => 'ok' })

    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: MCP_METHODS.TOOLS_LIST }) + '\n')
    await handle.notify(MCP_METHODS.TOOLS_LIST_CHANGED)
    await new Promise((r) => setTimeout(r, 40))

    // 每行都必须是完整可解析的 JSON
    expect(lines.length).toBeGreaterThanOrEqual(2)
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow()
    }
    handle.close()
  })
})
