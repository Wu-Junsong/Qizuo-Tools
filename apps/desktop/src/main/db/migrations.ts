import { backup, type DatabaseSync } from 'node:sqlite'
import { readdirSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { SCHEMA_V1 } from './schema'
import { withTransaction } from './transaction'

/** 迁移数组：下标即版本号。新增 schema 变更时追加函数并把 user_version 递增。 */
export const MIGRATIONS: Array<(db: DatabaseSync) => void> = [
  (db) => {
    for (const sql of SCHEMA_V1) db.exec(sql)
  }
]

export class MigrationError extends Error {
  constructor(
    public readonly backupFile: string | null,
    cause?: unknown
  ) {
    super(`database migration failed${backupFile ? `; backup=${backupFile}` : ''}`)
    this.name = 'MigrationError'
    this.cause = cause
  }
}

const BACKUP_RE = /^qizuo\.backup-v\d+-\d+\.db$/

function pruneBackups(dir: string, keep: number): void {
  try {
    const files = readdirSync(dir)
      .filter((name) => BACKUP_RE.test(name))
      .map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
    for (const file of files.slice(keep)) {
      try {
        unlinkSync(join(dir, file.name))
      } catch {
        // 清理旧备份失败不影响启动
      }
    }
  } catch {
    // 目录读取失败忽略
  }
}

export interface MigrationOutcome {
  from: number
  to: number
  backupFile: string | null
}

export async function runMigrations(
  db: DatabaseSync,
  dbPath: string,
  log?: (event: string, detail?: string) => void
): Promise<MigrationOutcome | null> {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
  const from = Number(row?.user_version ?? 0)
  const target = MIGRATIONS.length
  if (from >= target) return null

  let backupFile: string | null = null
  const dir = dirname(dbPath)
  const isFileDb = dbPath !== ':memory:' && !dbPath.startsWith('file::memory:')

  // 已有数据（from > 0）时迁移前先备份；空库（from = 0）无需备份
  if (isFileDb && from > 0) {
    backupFile = join(dir, `qizuo.backup-v${from}-${Date.now()}.db`)
    try {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      } catch {
        // 非 WAL 或忙时忽略
      }
      await backup(db, backupFile)
    } catch (err) {
      throw new MigrationError(null, err)
    }
  }

  try {
    withTransaction(db, () => {
      for (let i = from; i < target; i++) {
        const migrate = MIGRATIONS[i]
        if (migrate) migrate(db)
      }
      // PRAGMA 不支持参数绑定；此处拼接的是代码内整数常量，不含外部输入（唯一白名单）
      db.exec(`PRAGMA user_version = ${target}`)
    })
  } catch (err) {
    // withTransaction 已回滚；保留备份、不重置数据
    throw new MigrationError(backupFile, err)
  }

  if (backupFile && isFileDb) pruneBackups(dir, 2)
  log?.('migrated', `v${from} -> v${target}${backupFile ? ` backup=${backupFile}` : ''}`)
  return { from, to: target, backupFile }
}
