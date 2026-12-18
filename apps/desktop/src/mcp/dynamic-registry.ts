/**
 * 动态工具注册表：让 MCP 服务的长驻会话能感知「插件启停」与「插件实现更新」。
 *
 * 背景：stdio MCP 服务是一个长驻进程，只在启动时读一次数据库的话，
 * 用户在「工具管理」页关掉插件开关后，外部客户端仍然能拿到旧工具清单、
 * 甚至还能成功调用已停用的工具。
 *
 * 这里把「重新收集插件 → 重新加载工具 → 重建注册表」封装成一个对象，
 * 由 `McpServer` 在每次 tools/list 与 tools/call 之前调用。
 * 用「参与 MCP 的插件集合签名」判断状态是否真的变了，
 * 没变就短路，避免每次调用都重新 import 本地插件的 ESM 入口。
 *
 * 签名同时纳入本地插件 MCP 入口文件的修改时间：
 * 插件升级但工具名不变时（只换了实现），签名依然会变化，工具能热更新。
 */

import { statSync } from 'node:fs'
import { collectMcpPluginEntries, kvStorage } from './plugin-source'
import { findMcpEntry, loadMcpTools, type McpLogger, type McpModuleImporter } from './tool-registry'
import type { McpToolDefinition } from './server'
import type { McpPluginDb } from './plugin-source'

export interface DynamicRegistryOptions {
  /** 数据目录（含 qizuo.db 与 plugins/） */
  dataDir: string
  /** 数据库访问（可为 null：降级为只有内置工具可用） */
  db: McpPluginDb | null
  /** 内置插件的工具实现（按工具名索引） */
  builtinHandlers: Record<string, McpToolDefinition['handler']>
  logger?: McpLogger
  /** 动态导入插件 ESM 入口的实现（测试可注入） */
  importModule?: McpModuleImporter
  /** 工具集合变化时的回调（用于打日志 / 通知客户端） */
  onChanged?: (toolCount: number) => void
}

export class DynamicMcpRegistry {
  private lastSignature = ''
  private lastToolCount = -1
  private tools: McpToolDefinition[] = []

  constructor(private readonly options: DynamicRegistryOptions) {}

  /** 当前已加载的工具（副本） */
  list(): McpToolDefinition[] {
    return [...this.tools]
  }

  /**
   * 重新同步工具清单。
   * 状态没变时直接返回（短路），状态变了则重建并触发 onChanged。
   */
  async sync(): Promise<void> {
    const { entries } = collectMcpPluginEntries({
      dataDir: this.options.dataDir,
      db: this.options.db,
      ...(this.options.logger ? { logger: this.options.logger } : {})
    })

    const signature = this.computeSignature(entries)
    if (signature === this.lastSignature) return

    const withHandlers = entries.map((entry) => ({
      ...entry,
      ...(entry.installDir === null ? { builtinHandlers: this.options.builtinHandlers } : {})
    }))

    const loaded = await loadMcpTools({
      plugins: withHandlers,
      ...(this.options.logger ? { logger: this.options.logger } : {}),
      ...(this.options.importModule ? { importModule: this.options.importModule } : {}),
      createContext: (pluginId) => ({
        pluginId,
        storage: kvStorage(this.options.db, pluginId),
        logger: {
          info: (...args: unknown[]) => this.options.logger?.info(`[${pluginId}] ${args.join(' ')}`),
          warn: (...args: unknown[]) => this.options.logger?.warn(`[${pluginId}] ${args.join(' ')}`),
          error: (...args: unknown[]) => this.options.logger?.error(`[${pluginId}] ${args.join(' ')}`)
        }
      })
    })

    // 加载成功后才更新签名：万一 loadMcpTools 抛异常，
    // 签名保持旧值，下次 sync 还会重试，不会把工具集永久钉死。
    this.lastSignature = signature
    this.tools = loaded.tools
    if (this.tools.length !== this.lastToolCount) {
      this.lastToolCount = this.tools.length
      this.options.onChanged?.(this.tools.length)
    }
  }

  /**
   * 计算「参与 MCP 的插件集合」签名。
   * 包含三部分：插件 ID、声明的工具名、本地插件 MCP 入口文件的修改时间。
   */
  private computeSignature(entries: Awaited<ReturnType<typeof collectMcpPluginEntries>>['entries']): string {
    return entries
      .map((e) => {
        const toolNames = (e.mcp?.tools ?? []).map((t) => t.name).join(',')
        return `${e.pluginId}:${toolNames}:${this.entryMtime(e.installDir)}`
      })
      .sort()
      .join('|')
  }

  /** 本地插件 MCP 入口文件的修改时间（内置插件返回 0） */
  private entryMtime(installDir: string | null | undefined): string {
    if (!installDir) return '0'
    try {
      const entryPath = findMcpEntry(installDir)
      if (!entryPath) return '0'
      return String(statSync(entryPath).mtimeMs)
    } catch {
      return '0'
    }
  }
}
