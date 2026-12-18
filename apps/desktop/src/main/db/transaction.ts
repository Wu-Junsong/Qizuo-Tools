import type { DatabaseSync } from 'node:sqlite'

/** 数据库句柄类型别名（services 通过它拿到句柄而不直接依赖 node:sqlite）。 */
export type DbHandle = DatabaseSync

/**
 * 事务包装：BEGIN IMMEDIATE → fn() → COMMIT；异常 ROLLBACK 并原样重抛。
 * 禁止嵌套（Node 24 的 DatabaseSync.isTransaction 可用）。
 */
export function withTransaction<T>(db: DbHandle, fn: () => T): T {
  if (db.isTransaction) {
    throw new Error('withTransaction: nested transactions are not allowed')
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // 回滚失败不掩盖原始异常
    }
    throw err
  }
}
