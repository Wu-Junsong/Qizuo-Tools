import type { DatabaseSync } from 'node:sqlite'
import type { CapabilityId, PermissionDecision } from '@qizuo/plugin-sdk'

interface RawPermissionRow {
  plugin_id: string
  capability: string
  methods: string | null
  decision: PermissionDecision
  decided_at: number
}

export interface PermissionRow {
  pluginId: string
  capability: CapabilityId
  methods: string | null
  decision: PermissionDecision
  decidedAt: number
}

function mapRow(row: RawPermissionRow): PermissionRow {
  return {
    pluginId: row.plugin_id,
    capability: row.capability as CapabilityId,
    methods: row.methods,
    decision: row.decision,
    decidedAt: row.decided_at
  }
}

export class PermissionsRepo {
  constructor(private readonly db: DatabaseSync) {}

  list(pluginId?: string): PermissionRow[] {
    const rows = pluginId
      ? (this.db
          .prepare('SELECT * FROM permissions WHERE plugin_id = ? ORDER BY capability')
          .all(pluginId) as unknown as RawPermissionRow[])
      : (this.db.prepare('SELECT * FROM permissions ORDER BY plugin_id, capability').all() as unknown as RawPermissionRow[])
    return rows.map(mapRow)
  }

  isGranted(pluginId: string, capability: CapabilityId): boolean {
    const row = this.db
      .prepare('SELECT 1 AS x FROM permissions WHERE plugin_id = ? AND capability = ? AND decision = ?')
      .get(pluginId, capability, 'granted') as { x: number } | undefined
    return row !== undefined
  }

  grant(pluginId: string, capability: CapabilityId, at: number): void {
    this.db
      .prepare(
        `INSERT INTO permissions (plugin_id, capability, methods, decision, decided_at)
         VALUES (?, ?, NULL, 'granted', ?)
         ON CONFLICT(plugin_id, capability) DO UPDATE SET decision = 'granted', decided_at = excluded.decided_at`
      )
      .run(pluginId, capability, at)
  }

  deleteOne(pluginId: string, capability: CapabilityId): void {
    this.db
      .prepare('DELETE FROM permissions WHERE plugin_id = ? AND capability = ?')
      .run(pluginId, capability)
  }

  deleteByPlugin(pluginId: string): void {
    this.db.prepare('DELETE FROM permissions WHERE plugin_id = ?').run(pluginId)
  }

  countAll(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM permissions').get() as { c: number }
    return Number(row.c)
  }
}
