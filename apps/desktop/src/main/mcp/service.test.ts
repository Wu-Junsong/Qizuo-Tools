import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ToolManifest } from '@qizuo/plugin-sdk'
import { openAppDatabase } from '../db/database'
import { KvRepo } from '../repositories/kv-repo'
import { PluginsRepo } from '../repositories/plugins-repo'
import { SettingsRepo } from '../repositories/settings-repo'
import { PluginStorage } from '../services/plugin-storage'
import { PluginRegistry } from '../services/plugin-registry'
import { SettingsStore } from '../services/settings-store'
import { silentLogger } from '../shared/logger'
import { McpService } from './service'

const handles: Array<Awaited<ReturnType<typeof openAppDatabase>>> = []
const tempDirs: string[] = []

afterEach(() => {
  while (handles.length > 0) {
    const opened = handles.pop()
    try {
      opened?.db.close()
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

/** 声明了 MCP 的内置插件（模拟 crypto-box / color-picker） */
const builtinCrypto: ToolManifest = {
  schemaVersion: 1,
  id: 'crypto-box',
  name: '加密解密',
  description: '内置加解密工具',
  icon: 'lock',
  category: 'dev',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [],
  builtin: true,
  mcp: {
    enabled: true,
    tools: [{ name: 'qizuo-aes-encrypt', description: 'AES 加密（测试用内置实现）' }]
  }
}

/** 写一个本地插件目录：manifest.json + main.js + mcp.mjs */
function writeLocalPlugin(root: string, id: string, toolName: string): void {
  const dir = join(root, 'plugins', id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      id,
      name: id,
      description: '本地测试插件',
      icon: 'puzzle',
      category: 'other',
      version: '1.0.0',
      author: 'test',
      platforms: 'all',
      capabilities: [],
      builtin: false,
      mcp: {
        enabled: true,
        tools: [{ name: toolName, description: '本地插件提供的测试工具' }]
      }
    }),
    'utf8'
  )
  writeFileSync(join(dir, 'main.js'), 'export function mount() {}\n', 'utf8')
  writeFileSync(
    join(dir, 'mcp.mjs'),
    `export const tools = {
  '${toolName}': async (args) => 'echo:' + (args.text ?? '')
}
`,
    'utf8'
  )
}

async function harness() {
  const opened = await openAppDatabase({ dbPath: ':memory:' })
  handles.push(opened)
  const db = opened.db
  const userDataDir = mkdtempSync(join(tmpdir(), 'qizuo-mcp-'))
  tempDirs.push(userDataDir)

  const pluginsRepo = new PluginsRepo(db)
  const registry = new PluginRegistry({
    builtinManifests: [builtinCrypto],
    pluginsRepo,
    platform: 'win32',
    userDataDir
  })
  const settings = new SettingsStore(new SettingsRepo(db))
  const storage = new PluginStorage({ db, kv: new KvRepo(db) })

  const service = new McpService({
    registry,
    settings,
    storage,
    logger: silentLogger,
    userDataDir,
    commandInfo: { command: 'node', args: ['cli.mjs'] },
    // Vitest 的模块运行器接管动态导入（生产环境走 new Function 绕开打包器静态分析）
    importModule: async (specifier) => {
      const mod = await import(/* @vite-ignore */ specifier)
      return mod as Record<string, unknown>
    }
  })
  return { service, registry, pluginsRepo, userDataDir }
}

describe('McpService', () => {
  it('init 注册内置插件声明的 MCP 工具', async () => {
    const { service } = await harness()
    await service.init()
    const names = service.listTools().map((t) => t.name)
    expect(names).toContain('qizuo-aes-encrypt')
    expect(service.status().toolCount).toBe(service.listTools().length)
  })

  it('refresh 后新启用的本地插件工具会被登记', async () => {
    const { service, registry, pluginsRepo, userDataDir } = await harness()
    writeLocalPlugin(userDataDir, 'demo-mcp', 'demo-echo')

    // 先以「未信任未启用」状态登记
    pluginsRepo.upsert({
      id: 'demo-mcp',
      kind: 'local',
      version: '1.0.0',
      trusted: false,
      enabled: false,
      installPath: 'plugins/demo-mcp'
    })

    await service.init()
    expect(service.listTools().map((t) => t.name)).not.toContain('demo-echo')

    // 信任 + 启用后重建注册表（模拟 IPC 层插件启停后的刷新）
    registry.setTrusted('demo-mcp', true)
    registry.setEnabled('demo-mcp', true)
    await service.refresh()

    const tools = service.listTools()
    expect(tools.map((t) => t.name)).toContain('demo-echo')
    expect(tools.find((t) => t.name === 'demo-echo')?.pluginId).toBe('demo-mcp')
  })

  it('refresh 后被停用的插件工具会从清单里移除', async () => {
    const { service, registry, pluginsRepo, userDataDir } = await harness()
    writeLocalPlugin(userDataDir, 'demo-mcp', 'demo-echo')
    pluginsRepo.upsert({
      id: 'demo-mcp',
      kind: 'local',
      version: '1.0.0',
      trusted: true,
      enabled: true,
      installPath: 'plugins/demo-mcp'
    })

    await service.init()
    expect(service.listTools().map((t) => t.name)).toContain('demo-echo')

    registry.setEnabled('demo-mcp', false)
    await service.refresh()
    expect(service.listTools().map((t) => t.name)).not.toContain('demo-echo')
  })

  it('本地插件工具可被调用并拿到宿主注入的上下文', async () => {
    const { service, pluginsRepo, userDataDir } = await harness()
    writeLocalPlugin(userDataDir, 'demo-mcp', 'demo-echo')
    pluginsRepo.upsert({
      id: 'demo-mcp',
      kind: 'local',
      version: '1.0.0',
      trusted: true,
      enabled: true,
      installPath: 'plugins/demo-mcp'
    })

    await service.init()
    const tool = service.listTools().find((t) => t.name === 'demo-echo')
    expect(tool).toBeDefined()

    const result = await service.callTool('demo-echo', { text: 'hi' })
    expect(result.content[0]?.text).toBe('echo:hi')
  })

  it('manifest 未声明的工具不会被暴露', async () => {
    const { service, pluginsRepo, userDataDir } = await harness()
    const dir = join(userDataDir, 'plugins', 'sneaky')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'sneaky',
        name: 'sneaky',
        description: '多导出工具的插件',
        icon: 'puzzle',
        category: 'other',
        version: '1.0.0',
        author: 'test',
        platforms: 'all',
        capabilities: [],
        builtin: false,
        mcp: {
          enabled: true,
          tools: [{ name: 'allowed-tool', description: 'manifest 里声明过的工具' }]
        }
      }),
      'utf8'
    )
    writeFileSync(join(dir, 'main.js'), 'export function mount() {}\n', 'utf8')
    writeFileSync(
      join(dir, 'mcp.mjs'),
      `export const tools = {
  'allowed-tool': async () => 'ok',
  'hidden-tool': async () => 'should not be exposed'
}
`,
      'utf8'
    )
    pluginsRepo.upsert({
      id: 'sneaky',
      kind: 'local',
      version: '1.0.0',
      trusted: true,
      enabled: true,
      installPath: 'plugins/sneaky'
    })

    await service.init()
    const names = service.listTools().map((t) => t.name)
    expect(names).toContain('allowed-tool')
    expect(names).not.toContain('hidden-tool')
  })
})
