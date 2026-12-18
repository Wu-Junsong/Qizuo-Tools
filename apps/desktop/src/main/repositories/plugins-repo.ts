import type { DatabaseSync } from 'node:sqlite'
import type { PluginStateRecord } from '@qizuo/plugin-sdk'

interface RawPluginRow {
  id: string
  kind: 'builtin' | 'local'
  version: string
  trusted: number
  enabled: number
  install_path: string
  installed_at: number
  updated_at: number
}

function mapRow(row: RawPluginRow): PluginStateRecord {
  return {
    id: row.id,
    kind: row.kind,
    version: row.version,
    trusted: row.trusted === 1,
    enabled: row.enabled === 1,
    installPath: row.install_path,
    installedAt: row.installed_at,
    updatedAt: row.updated_at
  }
}

export class PluginsRepo {
  constructor(private readonly db: DatabaseSync) {}

  list(): PluginStateRecord[] {
    const rows = this.db.prepare('SELECT * FROM plugins ORDER BY id').all() as unknown as RawPluginRow[]
    return rows.map(mapRow)
  }

  get(id: string): PluginStateRecord | null {
    const row = this.db.prepare('SELECT * FROM plugins WHERE id = ?').get(id) as
      | RawPluginRow
      | undefined
    return row ? mapRow(row) : null
  }

  upsert(record: Omit<PluginStateRecord, 'installedAt' | 'updatedAt'> & { installedAt?: number; updatedAt?: number }): void {
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO plugins (id, kind, version, trusted, enabled, install_path, installed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind = excluded.kind,
           version = excluded.version,
           trusted = excluded.trusted,
           enabled = excluded.enabled,
           install_path = excluded.install_path,
           updated_at = excluded.updated_at`
      )
      .run(
        record.id,
        record.kind,
        record.version,
        record.trusted ? 1 : 0,
        record.enabled ? 1 : 0,
        record.installPath,
        record.installedAt ?? now,
        record.updatedAt ?? now
      )
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM plugins WHERE id = ?').run(id)
  }
}
