import type { RecentItem, UsageState } from '@qizuo/plugin-sdk'
import type { UsageRepo, UsageSnapshot } from '../repositories/usage-repo'

const RECENT_LIMIT = 8

export class UsageService {
  private readonly snapshots = new Map<string, UsageSnapshot | null>()

  constructor(private readonly repo: UsageRepo) {}

  state(): UsageState {
    const rows = this.repo.list()
    const favorites = rows
      .filter((r) => r.favorited)
      .sort((a, b) => b.favoriteSeq - a.favoriteSeq)
      .map((r) => r.pluginId)
    const recent: RecentItem[] = rows
      .filter((r) => r.lastUsedAt !== null)
      .sort((a, b) => b.useSeq - a.useSeq)
      .slice(0, RECENT_LIMIT)
      .map((r) => ({ id: r.pluginId, at: r.lastUsedAt as number }))
    return { favorites, recent }
  }

  /** 记录最近使用；缓存前值供 mount 失败时 rollback */
  record(pluginId: string): UsageState {
    const prev = this.repo.get(pluginId)
    this.snapshots.set(pluginId, prev ? { lastUsedAt: prev.lastUsedAt, useSeq: prev.useSeq } : null)
    this.repo.record(pluginId, Date.now())
    return this.state()
  }

  rollback(pluginId: string): UsageState {
    const prev = this.snapshots.get(pluginId)
    if (prev === undefined) return this.state()
    this.snapshots.delete(pluginId)
    const current = this.repo.get(pluginId)
    if (current) {
      if (prev === null) {
        if (current.favorited) {
          this.repo.rollback(pluginId, { lastUsedAt: null, useSeq: 0 })
        } else {
          this.repo.deleteByPlugin(pluginId)
        }
      } else {
        this.repo.rollback(pluginId, prev)
      }
    }
    return this.state()
  }

  clearRecent(): UsageState {
    this.repo.clearRecent()
    return this.state()
  }

  toggleFavorite(pluginId: string): UsageState {
    const row = this.repo.get(pluginId)
    this.repo.setFavorite(pluginId, !(row?.favorited ?? false))
    return this.state()
  }
}
