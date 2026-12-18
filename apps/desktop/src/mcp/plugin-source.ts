/**
 * MCP 插件数据源（纯 Node，无 Electron 依赖）。
 *
 * 说明：SQLite 只允许出现在 main/db/** 与 main/repositories/**，
 * 因此与数据库打交道的实现放在 `src/main/db/mcp-plugin-db.ts`，
 * 本文件只保留与数据库无关的契约与清单解析。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { validateManifest, type McpDecl } from '@qizuo/plugin-sdk'
import { BUILTIN_MCP_PLUGINS } from './builtin/registry'
import type { McpLogger, McpPluginEntry, McpPluginStorage } from './tool-registry'

/** plugins 表的一行（只取需要的列） */
export interface McpPluginRow {
  id: string
  kind: string
  enabled: number
  trusted: number
  install_path: string
  version: string
}

/** MCP 侧需要的最小数据库读写能力（由 main/db 层实现） */
export interface McpPluginDb {
  listPluginRows(): McpPluginRow[]
  kvGet(pluginId: string, key: string): string | null
  kvSet(pluginId: string, key: string, value: string): void
  kvRemove(pluginId: string, key: string): void
  kvKeys(pluginId: string): string[]
}

export interface CollectPluginsOptions {
  /** 数据目录（含 qizuo.db 与 plugins/） */
  dataDir: string
  /** 数据库访问（可为 null：此时只有内置插件参与 MCP） */
  db?: McpPluginDb | null
  logger?: McpLogger
}

export interface CollectedPlugins {
  entries: McpPluginEntry[]
}

/** 读取本地插件目录里的 manifest.json 并取出 mcp 声明 */
export function readLocalMcpDecl(
  installDir: string,
  logger?: McpLogger
): { decl?: McpDecl; name?: string } {
  const manifestPath = join(installDir, 'manifest.json')
  try {
    if (!existsSync(manifestPath)) return {}
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
    const checked = validateManifest(raw)
    if (!checked.ok) {
      logger?.warn(`插件 manifest 校验失败（${installDir}）：${checked.message}`)
      return {}
    }
    return {
      ...(checked.manifest.mcp ? { decl: checked.manifest.mcp } : {}),
      name: checked.manifest.name
    }
  } catch (err) {
    logger?.warn(`读取插件 manifest 失败（${manifestPath}）：${err instanceof Error ? err.message : String(err)}`)
    return {}
  }
}

/**
 * 收集所有参与 MCP 的插件条目。
 * - 内置插件：取静态注册表，并按数据库里的启停状态过滤；
 * - 本地插件：读 plugins 表 + 磁盘上的 manifest.json（要求已启用且已信任）。
 *
 * 启停语义与 `PluginRegistry.list()` 对齐：**数据库里没有对应行视为启用**
 * （内置插件默认开启），只有存在该行且 `enabled=0` 时才排除。
 * 这样「工具管理」页关掉开关后，对应的 MCP 工具会立即下线。
 */
export function collectMcpPluginEntries(options: CollectPluginsOptions): CollectedPlugins {
  const entries: McpPluginEntry[] = []
  const seen = new Set<string>()
  const db = options.db ?? null
  const rows = db ? db.listPluginRows() : []

  // 已停用的插件 ID 集合（内置插件也在这里生效）
  const disabled = new Set<string>()
  for (const row of rows) {
    if (!row.enabled) disabled.add(row.id)
  }

  for (const builtin of BUILTIN_MCP_PLUGINS) {
    if (seen.has(builtin.pluginId)) continue
    seen.add(builtin.pluginId)
    // 内置插件被停用后不再对外暴露 MCP 工具
    // （这里不打日志：collect 会在每次 tools/list 与 tools/call 时执行，
    //   打日志会刷屏；启停变化由调用方在签名变化时统一报告）
    if (disabled.has(builtin.pluginId)) continue
    entries.push({
      pluginId: builtin.pluginId,
      pluginName: builtin.pluginName,
      mcp: builtin.decl,
      installDir: null
    })
  }

  if (db) {
    for (const row of rows) {
      if (row.kind !== 'local' || seen.has(row.id)) continue
      seen.add(row.id)
      // 未启用或未信任的插件不参与 MCP
      if (!row.enabled || !row.trusted) continue
      const installDir = join(options.dataDir, row.install_path || join('plugins', row.id))
      const { decl, name } = readLocalMcpDecl(installDir, options.logger)
      if (!decl || decl.enabled !== true) continue
      entries.push({
        pluginId: row.id,
        pluginName: name ?? row.id,
        mcp: decl,
        installDir
      })
    }
  }

  return { entries }
}

/** 基于 plugin_kv 表的存储实现（CLI 与主进程共用同一份数据） */
export function kvStorage(db: McpPluginDb | null, pluginId: string): McpPluginStorage {
  return {
    async get<T = unknown>(key: string): Promise<T | undefined> {
      if (!db) return undefined
      try {
        const raw = db.kvGet(pluginId, key)
        if (raw === null) return undefined
        return JSON.parse(raw) as T
      } catch {
        return undefined
      }
    },
    async set(key: string, value: unknown): Promise<void> {
      if (!db) return
      try {
        const serialized = JSON.stringify(value)
        if (serialized === undefined) return
        db.kvSet(pluginId, key, serialized)
      } catch {
        // 存储失败不阻断工具执行
      }
    },
    async remove(key: string): Promise<void> {
      if (!db) return
      try {
        db.kvRemove(pluginId, key)
      } catch {
        // 忽略
      }
    },
    async keys(): Promise<string[]> {
      if (!db) return []
      try {
        return db.kvKeys(pluginId)
      } catch {
        return []
      }
    }
  }
}
