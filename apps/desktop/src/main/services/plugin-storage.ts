import { AppError, MSG } from '@qizuo/plugin-sdk'
import { withTransaction, type DbHandle } from '../db/transaction'
import type { KvRepo } from '../repositories/kv-repo'

export const KV_MAX_KEY_BYTES = 1024 * 1024
export const KV_MAX_PLUGIN_BYTES = 5 * 1024 * 1024

/** 工具持久数据（storage 能力）：命名空间隔离 + UTF-8 字节配额 + 同事务校验。 */
export class PluginStorage {
  constructor(private readonly deps: { db: DbHandle; kv: KvRepo }) {}

  get(pluginId: string, key: string): unknown {
    const raw = this.deps.kv.get(pluginId, key)
    if (raw === null) return undefined
    try {
      return JSON.parse(raw) as unknown
    } catch {
      return undefined
    }
  }

  keys(pluginId: string): string[] {
    return this.deps.kv.keys(pluginId)
  }

  set(pluginId: string, key: string, value: unknown): void {
    if (typeof key !== 'string' || key.length === 0) {
      throw new AppError('INVALID_ARG', '数据键名不能为空')
    }
    let serialized: string | undefined
    try {
      serialized = JSON.stringify(value)
    } catch {
      throw new AppError('INVALID_ARG', '数据无法序列化：包含循环引用')
    }
    if (serialized === undefined) {
      throw new AppError('INVALID_ARG', '数据无法序列化（支持 JSON 值）')
    }
    const bytes = Buffer.byteLength(serialized, 'utf8')
    if (bytes > KV_MAX_KEY_BYTES) {
      throw new AppError('VALIDATION_FAILED', MSG.KV_ITEM_TOO_LARGE)
    }
    const text = serialized
    withTransaction(this.deps.db, () => {
      const oldBytes = this.deps.kv.valueBytes(pluginId, key)
      const total = this.deps.kv.totalBytes(pluginId)
      if (total - oldBytes + bytes > KV_MAX_PLUGIN_BYTES) {
        throw new AppError('VALIDATION_FAILED', MSG.KV_QUOTA)
      }
      this.deps.kv.upsert(pluginId, key, text, Date.now())
    })
  }

  remove(pluginId: string, key: string): void {
    this.deps.kv.remove(pluginId, key)
  }

  clear(pluginId: string): void {
    this.deps.kv.clear(pluginId)
  }

  clearAll(): void {
    this.deps.kv.clearAll()
  }

  hasAny(pluginId: string): boolean {
    return this.deps.kv.hasAny(pluginId)
  }

  totalBytes(pluginId: string): number {
    return this.deps.kv.totalBytes(pluginId)
  }
}
