import type { DatabaseSync } from 'node:sqlite'
import { normalizeSettings, type Settings } from '@qizuo/plugin-sdk'

export class SettingsRepo {
  constructor(private readonly db: DatabaseSync) {}

  read(): Settings | null {
    const row = this.db.prepare('SELECT doc FROM settings WHERE id = 1').get() as
      | { doc?: string }
      | undefined
    if (!row?.doc) return null
    try {
      return normalizeSettings(JSON.parse(row.doc))
    } catch {
      return null
    }
  }

  write(doc: Settings, now: number = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO settings (id, doc, schema_version, updated_at) VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET doc = excluded.doc, schema_version = excluded.schema_version, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(doc), doc.schemaVersion, now)
  }
}
