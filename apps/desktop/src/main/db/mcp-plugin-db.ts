/**
 * MCP 侧的 SQLite 访问实现（node:sqlite 只允许出现在 main/db/**）。
 *
 * 同时服务两条链路：
 * - 主进程：用已打开的数据库句柄；
 * - stdio CLI：按数据目录自行打开（文件不存在时返回 null，降级为「只有内置工具可用」）。
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { McpPluginDb, McpPluginRow } from '../../mcp/plugin-source'

/** 用已打开的句柄构造 MCP 数据源 */
export function createMcpPluginDb(db: DatabaseSync): McpPluginDb {
  return {
    listPluginRows(): McpPluginRow[] {
      try {
        const rows = db
          .prepare('SELECT id, kind, enabled, trusted, install_path, version FROM plugins')
          .all() as unknown as McpPluginRow[]
        return rows.filter((r) => typeof r?.id === 'string')
      } catch {
        return []
      }
    },
    kvGet(pluginId: string, key: string): string | null {
      try {
        const row = db
          .prepare('SELECT value FROM plugin_kv WHERE plugin_id = ? AND key = ?')
          .get(pluginId, key) as { value?: string } | undefined
        return row?.value ?? null
      } catch {
        return null
      }
    },
    kvSet(pluginId: string, key: string, value: string): void {
      db.prepare(
        'INSERT INTO plugin_kv (plugin_id, key, value, updated_at) VALUES (?, ?, ?, ?) ' +
          'ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).run(pluginId, key, value, Date.now())
    },
    kvRemove(pluginId: string, key: string): void {
      db.prepare('DELETE FROM plugin_kv WHERE plugin_id = ? AND key = ?').run(pluginId, key)
    },
    kvKeys(pluginId: string): string[] {
      const rows = db
        .prepare('SELECT key FROM plugin_kv WHERE plugin_id = ?')
        .all(pluginId) as { key?: string }[]
      return rows.map((r) => String(r.key))
    }
  }
}

/**
 * 按数据目录打开数据库并构造 MCP 数据源。
 * 文件不存在或打不开时返回 null（CLI 仍能提供内置工具）。
 */
export function openMcpPluginDb(dataDir: string): { db: McpPluginDb; close(): void } | null {
  const dbPath = join(dataDir, 'qizuo.db')
  if (!existsSync(dbPath)) return null
  let handle: DatabaseSync
  try {
    handle = new DatabaseSync(dbPath)
    handle.exec('PRAGMA busy_timeout = 3000')
  } catch {
    return null
  }
  return {
    db: createMcpPluginDb(handle),
    close(): void {
      try {
        handle.close()
      } catch {
        // 忽略
      }
    }
  }
}
