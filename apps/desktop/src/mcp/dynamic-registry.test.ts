import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DynamicMcpRegistry } from './dynamic-registry'
import type { McpPluginDb, McpPluginRow } from './plugin-source'
import type { McpToolDefinition } from './server'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

/** 构造一个可变的假数据库（模拟插件启停） */
function fakeDb(rows: McpPluginRow[]): McpPluginDb & { rows: McpPluginRow[] } {
  return {
    rows,
    listPluginRows: () => rows,
    kvGet: () => null,
    kvSet: () => undefined,
    kvRemove: () => undefined,
    kvKeys: () => []
  }
}

/** 造一条 plugins 表记录 */
function row(partial: Partial<McpPluginRow>): McpPluginRow {
  return {
    id: 'x',
    kind: 'builtin',
    enabled: 1,
    trusted: 1,
    install_path: '',
    version: '1.0.0',
    ...partial
  }
}

/** 内置工具实现：返回一个固定处理器即可 */
const handlers: Record<string, McpToolDefinition['handler']> = {
  'qizuo-aes-encrypt': async () => 'ok'
}

describe('DynamicMcpRegistry', () => {
  it('停用的内置插件不产生工具', async () => {
    const db = fakeDb([
      row({ id: 'crypto-box', kind: 'builtin', enabled: 0 }),
      row({ id: 'color-picker', kind: 'builtin', enabled: 0 })
    ])
    const registry = new DynamicMcpRegistry({ dataDir: 'C:/data', db, builtinHandlers: handlers })
    await registry.sync()
    expect(registry.list()).toHaveLength(0)
  })

  it('启用的内置插件产生工具', async () => {
    const db = fakeDb([
      row({ id: 'crypto-box', kind: 'builtin', enabled: 1 }),
      row({ id: 'color-picker', kind: 'builtin', enabled: 0 })
    ])
    const registry = new DynamicMcpRegistry({ dataDir: 'C:/data', db, builtinHandlers: handlers })
    await registry.sync()
    const names = registry.list().map((t) => t.name)
    expect(names).toContain('qizuo-aes-encrypt')
    expect(names).not.toContain('qizuo-color-convert')
  })

  it('启停切换后再次 sync 会反映最新状态', async () => {
    const db = fakeDb([row({ id: 'crypto-box', kind: 'builtin', enabled: 0 })])
    const registry = new DynamicMcpRegistry({ dataDir: 'C:/data', db, builtinHandlers: handlers })

    await registry.sync()
    expect(registry.list()).toHaveLength(0)

    // 模拟用户在界面上打开开关
    db.rows[0].enabled = 1
    await registry.sync()
    expect(registry.list().map((t) => t.name)).toContain('qizuo-aes-encrypt')

    // 再关掉
    db.rows[0].enabled = 0
    await registry.sync()
    expect(registry.list()).toHaveLength(0)
  })

  it('状态未变化时短路（不重复触发 onChanged）', async () => {
    const db = fakeDb([row({ id: 'crypto-box', kind: 'builtin', enabled: 1 })])
    let changedCount = 0
    const registry = new DynamicMcpRegistry({
      dataDir: 'C:/data',
      db,
      builtinHandlers: handlers,
      onChanged: () => {
        changedCount += 1
      }
    })

    await registry.sync()
    await registry.sync()
    await registry.sync()
    expect(changedCount).toBe(1)
  })

  it('工具集合变化时通知 onChanged', async () => {
    const db = fakeDb([row({ id: 'crypto-box', kind: 'builtin', enabled: 0 })])
    const counts: number[] = []
    const registry = new DynamicMcpRegistry({
      dataDir: 'C:/data',
      db,
      builtinHandlers: handlers,
      onChanged: (count) => {
        counts.push(count)
      }
    })

    await registry.sync()
    db.rows[0].enabled = 1
    await registry.sync()
    db.rows[0].enabled = 0
    await registry.sync()

    expect(counts).toEqual([0, 1, 0])
  })

  it('数据库不可用时降级为内置工具仍可用', async () => {
    const registry = new DynamicMcpRegistry({
      dataDir: 'C:/data',
      db: null,
      builtinHandlers: handlers
    })
    await registry.sync()
    // 内置插件全部视为启用，crypto-box 的工具会带上（color-convert 无实现故被跳过）
    expect(registry.list().map((t) => t.name)).toEqual(['qizuo-aes-encrypt'])
  })

  it('本地插件实现更新（工具名不变）也能热更新', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'qizuo-mcp-hot-'))
    tempDirs.push(dataDir)

    // 写一个本地插件：manifest.json + mcp.mjs
    const dir = join(dataDir, 'plugins', 'demo')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'demo',
        name: 'demo',
        description: '演示插件',
        icon: 'puzzle',
        category: 'other',
        version: '1.0.0',
        author: 'test',
        platforms: 'all',
        capabilities: [],
        builtin: false,
        mcp: { enabled: true, tools: [{ name: 'demo-echo', description: '回显测试工具' }] }
      }),
      'utf8'
    )
    const mcpFile = join(dir, 'mcp.mjs')
    writeFileSync(mcpFile, "export const tools = { 'demo-echo': async () => 'v1' }\n", 'utf8')

    // 模拟「实现内容」：每次 importModule 读一遍文件，模拟重新加载
    let implementation = 'v1'
    const db = fakeDb([row({ id: 'demo', kind: 'local', enabled: 1, trusted: 1, install_path: 'plugins/demo' })])
    const registry = new DynamicMcpRegistry({
      dataDir,
      db,
      builtinHandlers: handlers,
      importModule: async () => ({
        tools: { 'demo-echo': async () => implementation }
      })
    })

    await registry.sync()
    expect(registry.list().map((t) => t.name)).toContain('demo-echo')
    const first = await registry.list().find((t) => t.name === 'demo-echo')?.handler?.({}, undefined)
    expect(JSON.stringify(first)).toContain('v1')

    // 只改实现、不改工具名：签名（纳入 mcp.mjs 的 mtime）应变化，工具被重新加载
    implementation = 'v2'
    await new Promise((r) => setTimeout(r, 10))
    writeFileSync(mcpFile, "export const tools = { 'demo-echo': async () => 'v2' }\n", 'utf8')
    // 显式设置 mtime，确保在毫秒精度下也能与上一次区分开
    const future = new Date(Date.now() + 5000)
    utimesSync(mcpFile, future, future)

    await registry.sync()
    const second = await registry.list().find((t) => t.name === 'demo-echo')?.handler?.({}, undefined)
    expect(JSON.stringify(second)).toContain('v2')
  })

  it('本地插件实现未变化时不重新加载（签名短路）', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'qizuo-mcp-hot-'))
    tempDirs.push(dataDir)

    const dir = join(dataDir, 'plugins', 'demo')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'demo',
        name: 'demo',
        description: '演示插件',
        icon: 'puzzle',
        category: 'other',
        version: '1.0.0',
        author: 'test',
        platforms: 'all',
        capabilities: [],
        builtin: false,
        mcp: { enabled: true, tools: [{ name: 'demo-echo', description: '回显测试工具' }] }
      }),
      'utf8'
    )
    writeFileSync(join(dir, 'mcp.mjs'), "export const tools = {}\n", 'utf8')

    let importCount = 0
    const db = fakeDb([row({ id: 'demo', kind: 'local', enabled: 1, trusted: 1, install_path: 'plugins/demo' })])
    const registry = new DynamicMcpRegistry({
      dataDir,
      db,
      builtinHandlers: handlers,
      importModule: async () => {
        importCount += 1
        return { tools: { 'demo-echo': async () => 'ok' } }
      }
    })

    await registry.sync()
    await registry.sync()
    await registry.sync()
    // 只在第一次真正加载过，后续都因签名未变而短路
    expect(importCount).toBe(1)
  })
})
