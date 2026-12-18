import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isCorruptionError, mapSqliteError } from './errors'
import { runMigrations } from './migrations'

export interface OpenDatabaseOptions {
  dbPath: string
  log?: (event: string, detail?: string) => void
}

export interface OpenDatabaseResult {
  db: DatabaseSync
  /** 打开时检测到损坏并已改名备份、重建空库 */
  recovered: boolean
  /** 损坏备份文件名（qizuo.corrupt-<ts>.db），无则 null */
  corruptBackupFile: string | null
  /** 迁移前生成的备份文件（qizuo.backup-v<old>-<ts>.db），无则 null */
  migrationBackupFile: string | null
}

function openRaw(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('PRAGMA journal_mode = WAL')
    db.exec('PRAGMA foreign_keys = ON')
    db.exec('PRAGMA busy_timeout = 3000')
    db.exec('PRAGMA synchronous = NORMAL')
    const row = db.prepare('PRAGMA quick_check').get() as Record<string, unknown> | undefined
    const value = row ? Object.values(row)[0] : undefined
    if (String(value).toLowerCase() !== 'ok') {
      throw new Error(`SQLITE_CORRUPT: quick_check returned ${String(value)}`)
    }
    return db
  } catch (err) {
    try {
      db.close()
    } catch {
      // ignore
    }
    throw err
  }
}

function renameCorruptFiles(dbPath: string): string {
  const ts = Date.now()
  const dir = dirname(dbPath)
  const base = basename(dbPath).replace(/\.db$/i, '')
  const target = `${base}.corrupt-${ts}.db`
  const pairs: Array<[string, string]> = [
    [dbPath, join(dir, target)],
    [`${dbPath}-wal`, join(dir, `${target}-wal`)],
    [`${dbPath}-shm`, join(dir, `${target}-shm`)]
  ]
  for (const [from, to] of pairs) {
    if (!existsSync(from)) continue
    try {
      renameSync(from, to)
    } catch {
      try {
        rmSync(from, { force: true })
      } catch {
        // 忽略：后续 open 失败会自然抛出
      }
    }
  }
  return target
}

/**
 * 打开应用数据库：PRAGMA → quick_check → 损坏则改名重建 → 迁移（含迁移前备份）。
 * 迁移失败会抛出 MigrationError（由 lifecycle 弹窗并退出，不重置数据）。
 */
export async function openAppDatabase(opts: OpenDatabaseOptions): Promise<OpenDatabaseResult> {
  const { dbPath, log } = opts
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })

  let db: DatabaseSync
  let recovered = false
  let corruptBackupFile: string | null = null

  try {
    db = openRaw(dbPath)
  } catch (err) {
    if (dbPath === ':memory:' || !isCorruptionError(err)) throw mapSqliteError(err)
    corruptBackupFile = renameCorruptFiles(dbPath)
    log?.('db-corrupt-renamed', corruptBackupFile)
    db = openRaw(dbPath)
    recovered = true
  }

  let outcome: Awaited<ReturnType<typeof runMigrations>> = null
  try {
    outcome = await runMigrations(db, dbPath, log)
  } catch (err) {
    // 迁移失败：关闭句柄后抛出（由 lifecycle 弹窗提示并退出），保留备份、不重置数据
    try {
      db.close()
    } catch {
      // ignore
    }
    throw err
  }
  return {
    db,
    recovered,
    corruptBackupFile,
    migrationBackupFile: outcome?.backupFile ?? null
  }
}

/** 退出前 checkpoint 并关闭句柄（幂等，重复调用不抛错）。 */
export function closeDatabase(db: DatabaseSync | null): void {
  if (!db) return
  try {
    if (db.isOpen !== false) db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } catch {
    // 已关闭或 checkpoint 失败忽略
  }
  try {
    db.close()
  } catch {
    // 已关闭忽略
  }
}
