import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from '../db/transaction'

export const RECENT_LIMIT = 8

interface RawUsageRow {
  plugin_id: string
  favorited: number
  favorite_seq: number
  last_used_at: number | null
  use_seq: number
}

export interface UsageRow {
  pluginId: string
  favorited: boolean
  favoriteSeq: number
  lastUsedAt: number | null
  useSeq: number
}

export interface UsageSnapshot {
  lastUsedAt: number | null
  useSeq: number
}

function mapRow(row: RawUsageRow): UsageRow {
  return {
    pluginId: row.plugin_id,
    favorited: row.favorited === 1,
    favoriteSeq: row.favorite_seq,
    lastUsedAt: row.last_used_at,
    useSeq: row.use_seq
  }
}

export class UsageRepo {
  constructor(private readonly db: DatabaseSync) {}

  list(): UsageRow[] {
    const rows = this.db.prepare('SELECT * FROM usage').all() as unknown as RawUsageRow[]
    return rows.map(mapRow)
  }

  get(pluginId: string): UsageRow | null {
    const row = this.db.prepare('SELECT * FROM usage WHERE plugin_id = ?').get(pluginId) as
      | RawUsageRow
      | undefined
    return row ? mapRow(row) : null
  }

  /** 写入最近使用：去重 + 只保留最近 8 条（清时间不清行，收藏不丢）。 */
  record(pluginId: string, at: number): void {
    withTransaction(this.db, () => {
      const seqRow = this.db.prepare('SELECT COALESCE(MAX(use_seq), 0) + 1 AS seq FROM usage').get() as {
        seq: number
      }
      const seq = Number(seqRow.seq)
      this.db
        .prepare(
          `INSERT INTO usage (plugin_id, favorited, favorite_seq, last_used_at, use_seq)
           VALUES (?, 0, 0, ?, ?)
           ON CONFLICT(plugin_id) DO UPDATE SET last_used_at = excluded.last_used_at, use_seq = excluded.use_seq`
        )
        .run(pluginId, at, seq)
      this.db
        .prepare(
          `UPDATE usage SET last_used_at = NULL, use_seq = 0
           WHERE last_used_at IS NOT NULL
             AND plugin_id NOT IN (
               SELECT plugin_id FROM usage WHERE last_used_at IS NOT NULL ORDER BY use_seq DESC LIMIT ?
             )`
        )
        .run(RECENT_LIMIT)
    })
  }

  rollback(pluginId: string, prev: UsageSnapshot): void {
    this.db
      .prepare('UPDATE usage SET last_used_at = ?, use_seq = ? WHERE plugin_id = ?')
      .run(prev.lastUsedAt, prev.useSeq, pluginId)
  }

  clearRecent(): void {
    this.db.prepare('UPDATE usage SET last_used_at = NULL, use_seq = 0 WHERE last_used_at IS NOT NULL').run()
  }

  setFavorite(pluginId: string, favorited: boolean): void {
    withTransaction(this.db, () => {
      if (favorited) {
        const seqRow = this.db
          .prepare('SELECT COALESCE(MAX(favorite_seq), 0) + 1 AS seq FROM usage')
          .get() as { seq: number }
        this.db
          .prepare(
            `INSERT INTO usage (plugin_id, favorited, favorite_seq, last_used_at, use_seq)
             VALUES (?, 1, ?, NULL, 0)
             ON CONFLICT(plugin_id) DO UPDATE SET favorited = 1, favorite_seq = excluded.favorite_seq`
          )
          .run(pluginId, Number(seqRow.seq))
      } else {
        this.db.prepare('UPDATE usage SET favorited = 0 WHERE plugin_id = ?').run(pluginId)
      }
    })
  }

  deleteByPlugin(pluginId: string): void {
    this.db.prepare('DELETE FROM usage WHERE plugin_id = ?').run(pluginId)
  }

  countAll(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM usage').get() as { c: number }
    return Number(row.c)
  }
}
