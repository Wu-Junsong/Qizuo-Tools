import { describe, expect, it } from 'vitest'
import {
  JSONRPC_ERRORS,
  MCP_METHODS,
  encodeJsonRpcMessage,
  jsonRpcFailure,
  jsonRpcSuccess,
  parseJsonRpcMessage
} from './protocol'
import { McpServer } from './server'
import { parseDataDirArg, resolveCliDataDir } from './data-dir'
import { loadMcpTools } from './tool-registry'
import { collectMcpPluginEntries, type McpPluginDb, type McpPluginRow } from './plugin-source'
import { BUILTIN_MCP_PLUGINS } from './builtin/registry'

describe('JSON-RPC 编解码', () => {
  it('请求可往返', () => {
    const raw = encodeJsonRpcMessage({ jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} })
    expect(raw).not.toContain('\n')
    const parsed = parseJsonRpcMessage(raw)
    expect(parsed).toMatchObject({ jsonrpc: '2.0', id: 7, method: 'tools/list' })
  })

  it('非法消息抛错', () => {
    expect(() => parseJsonRpcMessage('not json')).toThrow()
    expect(() => parseJsonRpcMessage('{"jsonrpc":"1.0","method":"x"}')).toThrow()
    expect(() => parseJsonRpcMessage('[]')).toThrow()
  })

  it('成功与失败响应结构正确', () => {
    expect(jsonRpcSuccess(1, { ok: true })).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } })
    const failed = jsonRpcFailure(2, JSONRPC_ERRORS.METHOD_NOT_FOUND, '没有这个方法')
    expect(failed.error?.code).toBe(-32601)
    expect(failed.error?.message).toBe('没有这个方法')
  })
})

describe('McpServer', () => {
  function makeServer(): McpServer {
    return new McpServer({ name: 'test', version: '1.0.0' })
  }

  it('注册后可列出工具；同名注册抛错', () => {
    const server = makeServer()
    server.registerTool({ name: 'a-tool', description: '测试工具', handler: async () => 'ok' })
    expect(server.listTools().map((t) => t.name)).toEqual(['a-tool'])
    expect(() =>
      server.registerTool({ name: 'a-tool', description: '重复', handler: async () => 'ok' })
    ).toThrow(/冲突/)
  })

  it('调用工具返回文本内容', async () => {
    const server = makeServer()
    server.registerTool({
      name: 'echo',
      description: '回显',
      handler: async (args) => `收到：${String(args.text ?? '')}`
    })
    const result = await server.callTool('echo', { text: 'hi' })
    expect(result.content[0]).toEqual({ type: 'text', text: '收到：hi' })
  })

  it('工具内部异常转为 isError 结果而不是协议错误', async () => {
    const server = makeServer()
    server.registerTool({
      name: 'boom',
      description: '抛错',
      handler: async () => {
        throw new Error('内部炸了')
      }
    })
    const result = await server.callTool('boom', {})
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('内部炸了')
  })

  it('initialize 回显受支持的协议版本', async () => {
    const server = makeServer()
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: MCP_METHODS.INITIALIZE,
      params: { protocolVersion: '2025-06-18' }
    })
    expect((res?.result as { protocolVersion: string }).protocolVersion).toBe('2025-06-18')

    const fallback = await server.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: MCP_METHODS.INITIALIZE,
      params: { protocolVersion: '1999-01-01' }
    })
    expect((fallback?.result as { protocolVersion: string }).protocolVersion).toBe('2024-11-05')
  })

  it('tools/list 返回工具元信息', async () => {
    const server = makeServer()
    server.registerTool({
      name: 'meta-tool',
      description: '带 schema',
      inputSchema: { type: 'object', properties: { a: { type: 'string' } } },
      handler: async () => 'ok'
    })
    const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: MCP_METHODS.TOOLS_LIST })
    const tools = (res?.result as { tools: { name: string; inputSchema?: unknown }[] }).tools
    expect(tools).toHaveLength(1)
    expect(tools[0]?.name).toBe('meta-tool')
    expect(tools[0]?.inputSchema).toBeTruthy()
  })

  it('调用未知工具返回 INVALID_PARAMS 错误', async () => {
    const server = makeServer()
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: MCP_METHODS.TOOLS_CALL,
      params: { name: 'missing' }
    })
    expect(res?.error?.code).toBe(JSONRPC_ERRORS.INVALID_PARAMS)
  })

  it('不支持的方法返回 METHOD_NOT_FOUND', async () => {
    const server = makeServer()
    const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'nope/nope' })
    expect(res?.error?.code).toBe(JSONRPC_ERRORS.METHOD_NOT_FOUND)
  })

  it('通知不产生响应', async () => {
    const server = makeServer()
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      method: MCP_METHODS.INITIALIZED
    })
    expect(res).toBeNull()
  })

  it('非法行返回 PARSE_ERROR 而不是抛异常', async () => {
    const server = makeServer()
    const line = await server.handleLine('{bad json')
    expect(line).toContain('-32700')
  })
})

describe('插件 MCP 工具加载', () => {
  it('只注册 manifest 声明过的工具', async () => {
    const handlers = {
      'decl-tool': async () => 'ok',
      'extra-tool': async () => '不该被注册'
    }
    const result = await loadMcpTools({
      plugins: [
        {
          pluginId: 'demo',
          pluginName: '示例',
          mcp: {
            enabled: true,
            tools: [{ name: 'decl-tool', description: '已声明的工具' }]
          },
          builtinHandlers: handlers
        }
      ]
    })
    expect(result.tools.map((t) => t.name)).toEqual(['decl-tool'])
    expect(result.warnings).toHaveLength(0)
  })

  it('声明了但未实现的工具给出警告', async () => {
    const result = await loadMcpTools({
      plugins: [
        {
          pluginId: 'demo',
          pluginName: '示例',
          mcp: { enabled: true, tools: [{ name: 'missing-tool', description: '未实现的工具' }] },
          builtinHandlers: {}
        }
      ]
    })
    expect(result.tools).toHaveLength(0)
    expect(result.warnings.join()).toContain('missing-tool')
  })

  it('未声明 MCP 的插件被跳过', async () => {
    const result = await loadMcpTools({
      plugins: [{ pluginId: 'demo', pluginName: '示例', mcp: { enabled: false } }]
    })
    expect(result.tools).toHaveLength(0)
    expect(result.warnings).toHaveLength(0)
  })

  it('工具名冲突时保留先注册的那个并给出警告', async () => {
    const result = await loadMcpTools({
      plugins: [
        {
          pluginId: 'a',
          pluginName: 'A',
          mcp: { enabled: true, tools: [{ name: 'same', description: '第一个工具' }] },
          builtinHandlers: { same: async () => 'A' }
        },
        {
          pluginId: 'b',
          pluginName: 'B',
          mcp: { enabled: true, tools: [{ name: 'same', description: '第二个工具' }] },
          builtinHandlers: { same: async () => 'B' }
        }
      ]
    })
    expect(result.tools).toHaveLength(1)
    expect(result.tools[0]?.pluginId).toBe('a')
    expect(result.warnings.join()).toContain('冲突')
  })

  it('本地插件缺少 mcp.mjs 时给出警告', async () => {
    const result = await loadMcpTools({
      plugins: [
        {
          pluginId: 'demo',
          pluginName: '示例',
          mcp: { enabled: true, tools: [{ name: 'x', description: '任意工具名称' }] },
          installDir: 'C:/nonexistent-plugin-dir'
        }
      ]
    })
    expect(result.tools).toHaveLength(0)
    expect(result.warnings.join()).toContain('mcp.mjs')
  })
})

describe('插件启停状态参与 MCP 注册', () => {
  /** 构造一个只读 plugins 表的假数据库 */
  function fakeDb(rows: Partial<McpPluginRow>[]): McpPluginDb {
    const full: McpPluginRow[] = rows.map((r) => ({
      id: r.id ?? '',
      kind: r.kind ?? 'builtin',
      enabled: r.enabled ?? 1,
      trusted: r.trusted ?? 1,
      install_path: r.install_path ?? '',
      version: r.version ?? '1.0.0'
    }))
    return {
      listPluginRows: () => full,
      kvGet: () => null,
      kvSet: () => undefined,
      kvRemove: () => undefined,
      kvKeys: () => []
    }
  }

  it('内置插件被停用后不参与 MCP', () => {
    const { entries } = collectMcpPluginEntries({
      dataDir: 'C:/data',
      db: fakeDb(
        BUILTIN_MCP_PLUGINS.map((p) => ({ id: p.pluginId, kind: 'builtin', enabled: 0 }))
      )
    })
    for (const p of BUILTIN_MCP_PLUGINS) {
      expect(entries.map((e) => e.pluginId)).not.toContain(p.pluginId)
    }
    expect(entries).toHaveLength(0)
  })

  it('内置插件启用时正常参与 MCP', () => {
    const { entries } = collectMcpPluginEntries({
      dataDir: 'C:/data',
      db: fakeDb(
        BUILTIN_MCP_PLUGINS.map((p, i) => ({
          id: p.pluginId,
          kind: 'builtin',
          enabled: i === 0 ? 1 : 0
        }))
      )
    })
    expect(entries.map((e) => e.pluginId)).toEqual([BUILTIN_MCP_PLUGINS[0]?.pluginId])
  })

  it('数据库中没有对应行时视为启用（内置插件默认开启）', () => {
    const { entries } = collectMcpPluginEntries({
      dataDir: 'C:/data',
      db: fakeDb([])
    })
    expect(entries.map((e) => e.pluginId).sort()).toEqual(
      BUILTIN_MCP_PLUGINS.map((p) => p.pluginId).sort()
    )
  })

  it('数据库不可用时内置插件全部可用（降级行为）', () => {
    const { entries } = collectMcpPluginEntries({ dataDir: 'C:/data', db: null })
    expect(entries.map((e) => e.pluginId).sort()).toEqual(
      BUILTIN_MCP_PLUGINS.map((p) => p.pluginId).sort()
    )
  })

  it('本地插件的未启用/未信任规则不受影响', () => {
    const { entries } = collectMcpPluginEntries({
      dataDir: 'C:/data',
      db: fakeDb([
        { id: 'demo', kind: 'local', enabled: 0, trusted: 1 },
        { id: 'demo2', kind: 'local', enabled: 1, trusted: 0 }
      ])
    })
    // 本地插件还要读磁盘 manifest，磁盘上没有时不会产生条目
    expect(entries.map((e) => e.pluginId)).not.toContain('demo')
    expect(entries.map((e) => e.pluginId)).not.toContain('demo2')
  })
})

describe('McpServer 工具清单刷新', () => {
  it('tools/list 前调用刷新钩子', async () => {
    let refreshCount = 0
    const server = new McpServer({
      name: 'test',
      version: '1.0.0',
      refreshTools: () => {
        refreshCount += 1
      }
    })
    server.registerTool({ name: 'a-tool', description: '工具', handler: async () => 'ok' })
    await server.handleMessage({ jsonrpc: '2.0', id: 1, method: MCP_METHODS.TOOLS_LIST })
    expect(refreshCount).toBe(1)
  })

  it('tools/call 前调用刷新钩子', async () => {
    let refreshCount = 0
    const server = new McpServer({
      name: 'test',
      version: '1.0.0',
      refreshTools: () => {
        refreshCount += 1
      }
    })
    server.registerTool({ name: 'a-tool', description: '工具', handler: async () => 'ok' })
    await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: MCP_METHODS.TOOLS_CALL,
      params: { name: 'a-tool' }
    })
    expect(refreshCount).toBe(1)
  })

  it('刷新钩子抛错不影响请求（按当前清单返回）', async () => {
    const server = new McpServer({
      name: 'test',
      version: '1.0.0',
      refreshTools: () => {
        throw new Error('刷新失败')
      }
    })
    server.registerTool({ name: 'a-tool', description: '工具', handler: async () => 'ok' })
    const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: MCP_METHODS.TOOLS_LIST })
    const tools = (res?.result as { tools: { name: string }[] }).tools
    expect(tools).toHaveLength(1)
  })

  it('刷新后被移除的工具无法再被调用', async () => {
    let enabled = true
    const server = new McpServer({
      name: 'test',
      version: '1.0.0',
      refreshTools: () => {
        if (!enabled) server.clearTools()
      }
    })
    server.registerTool({ name: 'a-tool', description: '工具', handler: async () => 'ok' })

    enabled = false
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: MCP_METHODS.TOOLS_CALL,
      params: { name: 'a-tool' }
    })
    expect(res?.error?.code).toBe(JSONRPC_ERRORS.INVALID_PARAMS)
  })

  it('initialize 声明支持工具清单变更通知', async () => {
    const server = new McpServer({ name: 'test', version: '1.0.0' })
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: MCP_METHODS.INITIALIZE,
      params: { protocolVersion: '2024-11-05' }
    })
    const capabilities = (res?.result as { capabilities: { tools: { listChanged: boolean } } }).capabilities
    expect(capabilities.tools.listChanged).toBe(true)
  })
})

describe('McpServer 工具清单替换', () => {
  it('replaceTools 替换清单并触发 onListChanged', () => {
    let changedCount = -1
    const server = new McpServer({
      name: 'test',
      version: '1.0.0',
      onListChanged: (count) => {
        changedCount = count
      }
    })
    const changed = server.replaceTools([
      { name: 'a-tool', description: '工具', handler: async () => 'ok' },
      { name: 'b-tool', description: '工具2', handler: async () => 'ok' }
    ])
    expect(changed).toBe(true)
    expect(server.listTools().map((t) => t.name)).toEqual(['a-tool', 'b-tool'])
    expect(changedCount).toBe(2)
  })

  it('replaceTools 清单没变时不触发 onListChanged', () => {
    let changedCount = 0
    const server = new McpServer({
      name: 'test',
      version: '1.0.0',
      onListChanged: () => {
        changedCount += 1
      }
    })
    const defs = [{ name: 'a-tool', description: '工具', handler: async () => 'ok' }]
    expect(server.replaceTools(defs)).toBe(true)
    expect(server.replaceTools(defs)).toBe(false)
    expect(changedCount).toBe(1)
  })

  it('replaceTools 会移除已下线工具', () => {
    const server = new McpServer({ name: 'test', version: '1.0.0' })
    server.replaceTools([
      { name: 'a-tool', description: '工具', handler: async () => 'ok' },
      { name: 'b-tool', description: '工具2', handler: async () => 'ok' }
    ])
    server.replaceTools([{ name: 'a-tool', description: '工具', handler: async () => 'ok' }])
    expect(server.listTools().map((t) => t.name)).toEqual(['a-tool'])
  })
})

describe('CLI 数据目录参数', () => {
  it('解析 --data-dir= 与 --data-dir 两种写法', () => {
    expect(parseDataDirArg(['--data-dir=D:/data'])).toMatch(/D:\\data$/)
    expect(parseDataDirArg(['--data-dir', 'D:/data'])).toMatch(/D:\\data$/)
  })

  it('没有该参数时返回 null', () => {
    expect(parseDataDirArg(['--other'])).toBeNull()
  })

  it('按脚本位置推断数据目录（目录不存在也用推断结果）', () => {
    const dev = resolveCliDataDir({
      argv: [],
      env: {},
      scriptPath: 'E:/repo/apps/desktop/out/mcp/cli.mjs'
    })
    expect(dev).toMatch(/apps[\\/]desktop[\\/]data$/)

    const packaged = resolveCliDataDir({
      argv: [],
      env: {},
      scriptPath: 'C:/Program Files/Qizuo Toolbox/resources/mcp/cli.mjs'
    })
    expect(packaged).toMatch(/Qizuo Toolbox[\\/]data$/)
  })

  it('环境变量优先于脚本位置推断', () => {
    const dir = resolveCliDataDir({
      argv: [],
      env: { QIZUO_DATA_DIR: 'D:/custom-data' },
      scriptPath: 'E:/repo/apps/desktop/out/mcp/cli.mjs'
    })
    expect(dir).toMatch(/D:\\custom-data$/)
  })
})
