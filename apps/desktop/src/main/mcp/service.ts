/**
 * 主进程的 MCP 服务：把「声明支持 MCP 的插件」注册成工具，并管理外部 MCP server。
 *
 * 两条链路：
 * - **出站**：插件声明 `mcp.enabled` → 本服务注册其工具 → 外部客户端通过 stdio CLI 调用；
 * - **入站**：本服务按配置拉起外部 MCP server → 插件通过 `ctx.mcp.callTool()` 调用外部工具。
 */

import { join } from 'node:path'
import {
  AppError,
  type McpCallRequest,
  type McpServerConfig,
  type McpServerState,
  type McpStatus,
  type McpToolInfo,
  type McpToolResult
} from '@qizuo/plugin-sdk'
import { McpServer } from '../../mcp/server'
import { McpClient } from '../../mcp/client'
import { loadMcpTools, type McpModuleImporter, type McpPluginEntry } from '../../mcp/tool-registry'
import { BUILTIN_MCP_HANDLER_NAMES, builtinMcpHandler } from '../../mcp/builtin/handlers'
import type { McpToolHandler } from '../../mcp/server'
import type { PluginRegistry } from '../services/plugin-registry'
import type { SettingsStore } from '../services/settings-store'
import type { PluginStorage } from '../services/plugin-storage'
import type { Logger } from '../shared/logger'

/** 内置工具实现表（按工具名索引） */
function builtinHandlerMap(): Record<string, McpToolHandler> {
  const map: Record<string, McpToolHandler> = {}
  // 工具清单来自实现本身，新增内置 MCP 工具时无需再改这里
  for (const name of BUILTIN_MCP_HANDLER_NAMES) {
    const handler = builtinMcpHandler(name)
    if (handler) map[name] = handler
  }
  return map
}

export interface McpServiceDeps {
  registry: PluginRegistry
  settings: SettingsStore
  storage: PluginStorage
  logger: Logger
  /** 数据目录（本地插件安装路径的根） */
  userDataDir: string
  /** stdio 入口的命令（设置页展示与复制用） */
  commandInfo: { command: string; args: string[] }
  /** 动态导入插件 ESM 入口的实现（默认走内置的 new Function 方式；测试可注入） */
  importModule?: McpModuleImporter
}

interface ExternalEntry {
  client: McpClient | null
  state: McpServerState
}

export class McpService {
  private readonly server: McpServer
  private readonly externals = new Map<string, ExternalEntry>()
  private ready = false

  constructor(private readonly deps: McpServiceDeps) {
    this.server = new McpServer({
      name: 'qizuo-toolbox',
      version: '0.1.0',
      onToolCall: (name) => this.deps.logger.info('mcp-tool-called', name),
      onError: (scope, err) =>
        this.deps.logger.warn('mcp-error', `${scope}: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  /** 加载所有声明支持 MCP 的插件并注册其工具 */
  async init(): Promise<void> {
    await this.refresh()
  }

  /**
   * 重建 MCP 工具注册表。
   *
   * 插件的安装 / 更新 / 移除 / 启停 / 信任状态变化后都要调用，
   * 否则设置页展示的工具清单会停留在应用启动时的状态。
   * （stdio CLI 每次启动都重读数据库，不受此影响。）
   */
  async refresh(): Promise<void> {
    const entries = this.collectEntries()
    const loaded = await loadMcpTools({
      plugins: entries,
      ...(this.deps.importModule ? { importModule: this.deps.importModule } : {}),
      logger: {
        info: (detail) => this.deps.logger.info('mcp', detail),
        warn: (detail) => this.deps.logger.warn('mcp', detail),
        error: (detail) => this.deps.logger.error('mcp', detail)
      },
      createContext: (pluginId) => ({
        pluginId,
        storage: {
          get: async <T,>(key: string): Promise<T | undefined> =>
            this.deps.storage.get(pluginId, key) as T | undefined,
          set: async (key: string, value: unknown): Promise<void> => {
            this.deps.storage.set(pluginId, key, value)
          },
          remove: async (key: string): Promise<void> => {
            this.deps.storage.remove(pluginId, key)
          },
          keys: async (): Promise<string[]> => this.deps.storage.keys(pluginId)
        },
        logger: {
          info: (...args: unknown[]) => this.deps.logger.info('mcp-plugin', `[${pluginId}] ${args.join(' ')}`),
          warn: (...args: unknown[]) => this.deps.logger.warn('mcp-plugin', `[${pluginId}] ${args.join(' ')}`),
          error: (...args: unknown[]) => this.deps.logger.error('mcp-plugin', `[${pluginId}] ${args.join(' ')}`)
        }
      })
    })
    this.server.clearTools()
    for (const warning of loaded.warnings) this.deps.logger.warn('mcp', warning)
    for (const tool of loaded.tools) {
      try {
        this.server.registerTool(tool)
      } catch (err) {
        this.deps.logger.warn('mcp', err instanceof Error ? err.message : String(err))
      }
    }
    this.ready = true
    this.deps.logger.info('mcp', `已注册 ${loaded.tools.length} 个 MCP 工具`)
  }

  private collectEntries(): McpPluginEntry[] {
    const handlers = builtinHandlerMap()
    const entries: McpPluginEntry[] = []
    for (const descriptor of this.deps.registry.list()) {
      const decl = descriptor.manifest.mcp
      if (!decl || decl.enabled !== true) continue
      if (!descriptor.enabled) continue
      entries.push({
        pluginId: descriptor.manifest.id,
        pluginName: descriptor.manifest.name,
        mcp: decl,
        installDir: descriptor.installPath ? join(this.deps.userDataDir, descriptor.installPath) : null,
        ...(descriptor.kind === 'builtin' ? { builtinHandlers: handlers } : {})
      })
    }
    return entries
  }

  /** 宿主 MCP 状态（设置页展示） */
  status(): McpStatus {
    return {
      ready: this.ready,
      command: this.deps.commandInfo.command,
      args: this.deps.commandInfo.args,
      toolCount: this.server.listTools().length,
      serverCount: this.deps.settings.get().mcpServers.length
    }
  }

  /** 已注册的 MCP 工具清单 */
  listTools(): McpToolInfo[] {
    return this.server.listTools().map((t) => ({
      name: t.name,
      description: t.description,
      ...(t.inputSchema ? { inputSchema: t.inputSchema as McpToolInfo['inputSchema'] } : {}),
      pluginId: t.pluginId ?? null
    }))
  }

  /** 调用本机已登记的 MCP 工具（与 stdio CLI 共用同一份注册表） */
  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    return this.server.callTool(name, args)
  }

  /** 外部 MCP server 列表（含运行状态） */
  listServers(): McpServerState[] {
    const configs = this.deps.settings.get().mcpServers
    return configs.map((config) => this.stateOf(config))
  }

  private stateOf(config: McpServerConfig): McpServerState {
    const entry = this.externals.get(config.id)
    if (entry && entry.state.config.command === config.command) return entry.state
    return { config, status: 'unknown', tools: [] }
  }

  /** 新增或更新外部 MCP server 配置 */
  async upsertServer(config: McpServerConfig): Promise<McpServerState[]> {
    const current = this.deps.settings.get().mcpServers
    const index = current.findIndex((s) => s.id === config.id)
    const next = [...current]
    if (index >= 0) next[index] = config
    else next.push(config)
    this.deps.settings.patch({ mcpServers: next })
    // 配置变了就断开旧连接，下次调用时按新配置重连
    await this.disconnect(config.id)
    return this.listServers()
  }

  /** 删除外部 MCP server 配置 */
  async removeServer(id: string): Promise<McpServerState[]> {
    const next = this.deps.settings.get().mcpServers.filter((s) => s.id !== id)
    this.deps.settings.patch({ mcpServers: next })
    await this.disconnect(id)
    return this.listServers()
  }

  /** 测试连接：拉起外部 server 并拉取工具清单 */
  async testServer(id: string): Promise<McpServerState> {
    const config = this.deps.settings.get().mcpServers.find((s) => s.id === id)
    if (!config) throw new AppError('NOT_FOUND', '未找到该 MCP server 配置')
    await this.disconnect(id)
    try {
      const client = await McpClient.connect({
        command: config.command,
        args: config.args,
        ...(config.env ? { env: config.env } : {})
      })
      const tools = await client.listTools()
      const state: McpServerState = {
        config,
        status: 'ready',
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description ?? '',
          ...(t.inputSchema ? { inputSchema: t.inputSchema as McpToolInfo['inputSchema'] } : {}),
          pluginId: null
        }))
      }
      this.externals.set(id, { client, state })
      return state
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const state: McpServerState = { config, status: 'error', tools: [], error: message }
      this.externals.set(id, { client: null, state })
      this.deps.logger.warn('mcp-server-test-failed', `${id}: ${message}`)
      return state
    }
  }

  private async disconnect(id: string): Promise<void> {
    const entry = this.externals.get(id)
    if (!entry) return
    this.externals.delete(id)
    if (entry.client) {
      try {
        await entry.client.close()
      } catch {
        // 忽略
      }
    }
  }

  /** 插件调用外部 MCP server 的工具 */
  async callExternal(request: McpCallRequest): Promise<McpToolResult> {
    const config = this.deps.settings.get().mcpServers.find((s) => s.id === request.serverId)
    if (!config) throw new AppError('NOT_FOUND', `未找到 MCP server：${request.serverId}`)
    if (!config.enabled) throw new AppError('PERMISSION_DENIED', `MCP server「${config.name}」已停用`)

    let entry = this.externals.get(config.id)
    if (!entry?.client || !entry.client.isRunning) {
      entry = await this.connectExternal(config)
    }
    const client = entry?.client
    if (!client) throw new AppError('INTERNAL_ERROR', `MCP server「${config.name}」连接失败`)
    try {
      return await client.callTool(request.tool, request.arguments ?? {})
    } catch (err) {
      // 连接断开时清缓存，下次重连
      await this.disconnect(config.id)
      throw new AppError('INTERNAL_ERROR', err instanceof Error ? err.message : String(err))
    }
  }

  private async connectExternal(config: McpServerConfig): Promise<ExternalEntry> {
    try {
      const client = await McpClient.connect({
        command: config.command,
        args: config.args,
        ...(config.env ? { env: config.env } : {})
      })
      const tools = await client.listTools()
      const entry: ExternalEntry = {
        client,
        state: {
          config,
          status: 'ready',
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description ?? '',
            ...(t.inputSchema ? { inputSchema: t.inputSchema as McpToolInfo['inputSchema'] } : {}),
            pluginId: null
          }))
        }
      }
      this.externals.set(config.id, entry)
      return entry
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.externals.set(config.id, {
        client: null,
        state: { config, status: 'error', tools: [], error: message }
      })
      this.deps.logger.warn('mcp-server-connect-failed', `${config.id}: ${message}`)
      throw new AppError('INTERNAL_ERROR', `连接 MCP server「${config.name}」失败：${message}`)
    }
  }

  /** 退出前断开所有外部连接 */
  async dispose(): Promise<void> {
    for (const id of [...this.externals.keys()]) {
      await this.disconnect(id)
    }
  }
}
