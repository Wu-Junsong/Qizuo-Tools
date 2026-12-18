import type { DatabaseSync } from 'node:sqlite'

export class KvRepo {
  constructor(private readonly db: DatabaseSync) {}

  get(pluginId: string, key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM plugin_kv WHERE plugin_id = ? AND key = ?')
      .get(pluginId, key) as { value: string } | undefined
    return row?.value ?? null
  }

  keys(pluginId: string): string[] {
    const rows = this.db
      .prepare('SELECT key FROM plugin_kv WHERE plugin_id = ? ORDER BY key')
      .all(pluginId) as unknown as Array<{ key: string }>
    return rows.map((r) => r.key)
  }

  valueBytes(pluginId: string, key: string): number {
    const row = this.db
      .prepare(
        'SELECT COALESCE(length(CAST(value AS BLOB)), 0) AS bytes FROM plugin_kv WHERE plugin_id = ? AND key = ?'
      )
      .get(pluginId, key) as { bytes: number } | undefined
    return Number(row?.bytes ?? 0)
  }

  totalBytes(pluginId: string): number {
    const row = this.db
      .prepare(
        'SELECT COALESCE(SUM(length(CAST(value AS BLOB))), 0) AS bytes FROM plugin_kv WHERE plugin_id = ?'
      )
      .get(pluginId) as { bytes: number }
    return Number(row.bytes)
  }

  upsert(pluginId: string, key: string, value: string, at: number): void {
    this.db
      .prepare(
        `INSERT INTO plugin_kv (plugin_id, key, value, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(pluginId, key, value, at)
  }

  remove(pluginId: string, key: string): void {
    this.db.prepare('DELETE FROM plugin_kv WHERE plugin_id = ? AND key = ?').run(pluginId, key)
  }

  clear(pluginId: string): void {
    this.db.prepare('DELETE FROM plugin_kv WHERE plugin_id = ?').run(pluginId)
  }

  clearAll(): void {
    this.db.prepare('DELETE FROM plugin_kv').run()
  }

  hasAny(pluginId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS x FROM plugin_kv WHERE plugin_id = ? LIMIT 1')
      .get(pluginId) as { x: number } | undefined
    return row !== undefined
  }

  countAll(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM plugin_kv').get() as { c: number }
    return Number(row.c)
  }
}
