import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { closeDatabase, openAppDatabase } from './database'
import { MIGRATIONS, MigrationError, runMigrations } from './migrations'
import { withTransaction } from './transaction'
import { EXPECTED_TABLES } from './schema'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'qizuo-db-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('openAppDatabase', () => {
  it('内存库：建表、user_version=1、quick_check 通过', async () => {
    const { db, recovered } = await openAppDatabase({ dbPath: ':memory:' })
    expect(recovered).toBe(false)
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as unknown as Array<{
        name: string
      }>
    ).map((t) => t.name)
    for (const table of EXPECTED_TABLES) expect(tables).toContain(table)
    const ver = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(ver.user_version).toBe(1)
    closeDatabase(db)
  })

  it('磁盘库：WAL 模式并落盘；关闭后文件存在', async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'qizuo.db')
    const { db } = await openAppDatabase({ dbPath })
    const mode = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }
    expect(mode.journal_mode).toBe('wal')
    closeDatabase(db)
    expect(existsSync(dbPath)).toBe(true)
  })

  it('损坏库：改名 qizuo.corrupt-<ts>.db 并重建空库', async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'qizuo.db')
    writeFileSync(dbPath, 'this is definitely not a sqlite database file', 'utf8')
    const { db, recovered, corruptBackupFile } = await openAppDatabase({ dbPath })
    expect(recovered).toBe(true)
    expect(corruptBackupFile).toMatch(/^qizuo\.corrupt-\d+\.db$/)
    expect(existsSync(join(dir, corruptBackupFile as string))).toBe(true)
    const row = db.prepare('SELECT COUNT(*) AS c FROM settings').get() as { c: number }
    expect(row.c).toBe(0)
    closeDatabase(db)
  })

  it('迁移前备份：旧版本升级时生成 qizuo.backup-v1-*.db 并保留数据', async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'qizuo.db')
    const first = await openAppDatabase({ dbPath })
    first.db.prepare("INSERT INTO settings (id, doc, schema_version, updated_at) VALUES (1, '{\"schemaVersion\":1}', 1, 1)").run()
    closeDatabase(first.db)

    const extra = (db: DatabaseSync): void => {
      db.exec('CREATE TABLE IF NOT EXISTS extra_note (id INTEGER PRIMARY KEY, note TEXT)')
    }
    MIGRATIONS.push(extra)
    try {
      const second = await openAppDatabase({ dbPath })
      try {
        expect(second.migrationBackupFile).toMatch(/qizuo\.backup-v1-\d+\.db$/)
        expect(existsSync(second.migrationBackupFile as string)).toBe(true)
        const ver = second.db.prepare('PRAGMA user_version').get() as { user_version: number }
        expect(ver.user_version).toBe(2)
        const row = second.db.prepare('SELECT doc FROM settings WHERE id = 1').get() as { doc: string }
        expect(row.doc).toContain('schemaVersion')
      } finally {
        closeDatabase(second.db)
      }
    } finally {
      MIGRATIONS.pop()
    }
  })

  it('迁移失败：回滚、保留备份、不重置原数据并抛 MigrationError', async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'qizuo.db')
    const first = await openAppDatabase({ dbPath })
    first.db.prepare("INSERT INTO settings (id, doc, schema_version, updated_at) VALUES (1, '{\"schemaVersion\":1}', 1, 1)").run()
    closeDatabase(first.db)

    const broken = (db: DatabaseSync): void => {
      db.exec('CREATE TABLE should_rollback (id INTEGER PRIMARY KEY)')
      throw new Error('boom')
    }
    MIGRATIONS.push(broken)
    try {
      await expect(openAppDatabase({ dbPath })).rejects.toBeInstanceOf(MigrationError)
      // 原库仍是 v1，数据完好
      const raw = new DatabaseSync(dbPath)
      try {
        const ver = raw.prepare('PRAGMA user_version').get() as { user_version: number }
        expect(ver.user_version).toBe(1)
        const row = raw.prepare('SELECT doc FROM settings WHERE id = 1').get() as { doc: string }
        expect(row.doc).toContain('schemaVersion')
        const tables = raw.prepare("SELECT name FROM sqlite_master WHERE name = 'should_rollback'").all()
        expect(tables.length).toBe(0)
      } finally {
        raw.close()
      }
      expect(readdirSync(dir).some((f) => /^qizuo\.backup-v1-\d+\.db$/.test(f))).toBe(true)
    } finally {
      MIGRATIONS.pop()
    }
  })

  it('runMigrations 对已是最新版本的库是幂等的（返回 null）', async () => {
    const { db } = await openAppDatabase({ dbPath: ':memory:' })
    expect(await runMigrations(db, ':memory:')).toBeNull()
    closeDatabase(db)
  })
})

describe('withTransaction', () => {
  it('提交、回滚、禁止嵌套', async () => {
    const { db } = await openAppDatabase({ dbPath: ':memory:' })
    db.exec('CREATE TABLE tx_test (id INTEGER PRIMARY KEY)')
    withTransaction(db, () => {
      db.prepare('INSERT INTO tx_test (id) VALUES (1)').run()
    })
    expect((db.prepare('SELECT COUNT(*) AS c FROM tx_test').get() as { c: number }).c).toBe(1)

    expect(() =>
      withTransaction(db, () => {
        db.prepare('INSERT INTO tx_test (id) VALUES (2)').run()
        throw new Error('rollback me')
      })
    ).toThrow('rollback me')
    expect((db.prepare('SELECT COUNT(*) AS c FROM tx_test').get() as { c: number }).c).toBe(1)

    expect(() =>
      withTransaction(db, () => {
        withTransaction(db, () => undefined)
      })
    ).toThrow(/nested/)
    closeDatabase(db)
  })
})
