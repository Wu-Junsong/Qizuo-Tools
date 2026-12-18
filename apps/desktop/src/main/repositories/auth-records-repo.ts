import type { DatabaseSync } from 'node:sqlite'
import type { AuthAction, AuthRecord, CapabilityId } from '@qizuo/plugin-sdk'
import { withTransaction } from '../db/transaction'

export const AUTH_RECORD_LIMIT = 200

interface RawAuthRow {
  id: number
  plugin_id: string
  capability: string
  action: AuthAction
  at: number
}

function mapRow(row: RawAuthRow): AuthRecord {
  return {
    id: row.id,
    pluginId: row.plugin_id,
    capability: row.capability as CapabilityId,
    action: row.action,
    at: row.at
  }
}

export class AuthRecordsRepo {
  constructor(private readonly db: DatabaseSync) {}

  add(pluginId: string, capability: CapabilityId, action: AuthAction, at: number): void {
    withTransaction(this.db, () => {
      this.db
        .prepare('INSERT INTO auth_records (plugin_id, capability, action, at) VALUES (?, ?, ?, ?)')
        .run(pluginId, capability, action, at)
      this.db
        .prepare(
          `DELETE FROM auth_records
           WHERE id NOT IN (SELECT id FROM auth_records ORDER BY at DESC, id DESC LIMIT ?)`
        )
        .run(AUTH_RECORD_LIMIT)
    })
  }

  list(limit = AUTH_RECORD_LIMIT): AuthRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM auth_records ORDER BY at DESC, id DESC LIMIT ?')
      .all(limit) as unknown as RawAuthRow[]
    return rows.map(mapRow)
  }

  deleteByPlugin(pluginId: string): void {
    this.db.prepare('DELETE FROM auth_records WHERE plugin_id = ?').run(pluginId)
  }

  countAll(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM auth_records').get() as { c: number }
    return Number(row.c)
  }
}
