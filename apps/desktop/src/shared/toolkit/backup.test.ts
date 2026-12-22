import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  backupArchiveName,
  backupDateFolderName,
  backupSourceName,
  backupTimestamp,
  joinUnder,
  planBackup
} from './backup'

/** 固定的本地时刻：2026-12-22 14:30:25 */
const T = new Date(2026, 11, 22, 14, 30, 25)

describe('backupSourceName', () => {
  it('取路径最后一段，兼容两种分隔符', () => {
    expect(backupSourceName('D:\\backup\\项目资料')).toBe('项目资料')
    expect(backupSourceName('D:\\backup\\项目资料\\')).toBe('项目资料')
    expect(backupSourceName('/home/user/photos')).toBe('photos')
  })

  it('根目录取不到名字时为空', () => {
    expect(backupSourceName('D:\\')).toBe('')
    expect(backupSourceName('')).toBe('')
  })
})

describe('joinUnder', () => {
  it('沿用父路径的反斜杠风格', () => {
    expect(joinUnder('D:\\backup', '2026-12-22')).toBe('D:\\backup\\2026-12-22')
    expect(joinUnder('D:\\backup\\', '2026-12-22')).toBe('D:\\backup\\2026-12-22')
  })

  it('无反斜杠时用正斜杠', () => {
    expect(joinUnder('/tmp/backup', '2026-12-22')).toBe('/tmp/backup/2026-12-22')
  })
})

describe('backupDateFolderName', () => {
  it('按本地时区输出 YYYY-MM-DD，个位数补零', () => {
    expect(backupDateFolderName(T)).toBe('2026-12-22')
    expect(backupDateFolderName(new Date(2026, 0, 5))).toBe('2026-01-05')
  })

  it('跨午夜后落到新日期文件夹', () => {
    expect(backupDateFolderName(new Date(2026, 11, 22, 23, 59, 59))).toBe('2026-12-22')
    expect(backupDateFolderName(new Date(2026, 11, 23, 0, 0, 0))).toBe('2026-12-23')
  })
})

describe('backupTimestamp', () => {
  it('输出 YYYYMMDD-HHmmss，个位数补零', () => {
    expect(backupTimestamp(T)).toBe('20261222-143025')
    expect(backupTimestamp(new Date(2026, 0, 5, 3, 7, 9))).toBe('20260105-030709')
  })
})

describe('backupArchiveName', () => {
  it('默认为 源文件夹名-时间戳.zip', () => {
    expect(backupArchiveName('D:\\资料\\项目文件', T)).toBe('项目文件-20261222-143025.zip')
  })

  it('源名取不到时用 backup 兜底', () => {
    expect(backupArchiveName('D:\\', T)).toBe('backup-20261222-143025.zip')
  })

  it('重名时追加 -2 序号', () => {
    expect(backupArchiveName('D:\\src', T, ['src-20261222-143025.zip'])).toBe(
      'src-20261222-143025-2.zip'
    )
  })

  it('连续重名时序号递增到空闲位', () => {
    const existing = [
      'src-20261222-143025.zip',
      'src-20261222-143025-2.zip',
      'src-20261222-143025-3.zip'
    ]
    expect(backupArchiveName('D:\\src', T, existing)).toBe('src-20261222-143025-4.zip')
  })

  it('不同名的不受影响', () => {
    expect(backupArchiveName('D:\\src', T, ['other.zip', 'src-20261222-120000.zip'])).toBe(
      'src-20261222-143025.zip'
    )
  })
})

describe('planBackup', () => {
  it('产出 目标目录/日期子文件夹/zip 完整路径', () => {
    const plan = planBackup({ targetDir: 'D:\\backup', sourcePath: 'E:\\资料\\项目文件', date: T })
    expect(plan.dateDir).toBe('D:\\backup\\2026-12-22')
    expect(plan.zipName).toBe('项目文件-20261222-143025.zip')
    expect(plan.zipPath).toBe('D:\\backup\\2026-12-22\\项目文件-20261222-143025.zip')
  })

  it('同一天多次备份复用日期文件夹、时间戳不同则 zip 名不同', () => {
    const first = planBackup({ targetDir: 'D:\\backup', sourcePath: 'D:\\src', date: T })
    const second = planBackup({
      targetDir: 'D:\\backup',
      sourcePath: 'D:\\src',
      date: new Date(2026, 11, 22, 14, 30, 27)
    })
    expect(second.dateDir).toBe(first.dateDir)
    expect(second.zipName).not.toBe(first.zipName)
  })

  it('同一秒的两次备份靠序号区分（按已存在文件名）', () => {
    const first = planBackup({ targetDir: 'D:\\backup', sourcePath: 'D:\\src', date: T })
    const second = planBackup({
      targetDir: 'D:\\backup',
      sourcePath: 'D:\\src',
      date: T,
      existingNames: [first.zipName]
    })
    expect(second.dateDir).toBe(first.dateDir)
    expect(second.zipName).toBe('src-20261222-143025-2.zip')
  })
})

describe('真实文件系统下的完整流程', () => {
  it('同一秒备份两次：日期文件夹复用、zip 不互相覆盖（临时目录在系统 tmp）', () => {
    const targetDir = mkdtempSync(join(tmpdir(), 'qizuo-backup-test-'))
    try {
      const sourceDir = join(targetDir, 'src')
      mkdirSync(sourceDir, { recursive: true })
      writeFileSync(join(sourceDir, 'a.txt'), 'hello')

      // 第一次备份：建日期文件夹 → 落一个 zip
      const first = planBackup({ targetDir, sourcePath: sourceDir, date: T })
      mkdirSync(first.dateDir, { recursive: true })
      writeFileSync(first.zipPath, 'fake archive 1')
      expect(existsSync(first.zipPath)).toBe(true)

      // 第二次备份（同一秒）：先读日期文件夹里已有的文件名，再规划
      const existing = readdirSync(first.dateDir)
      const second = planBackup({
        targetDir,
        sourcePath: sourceDir,
        date: T,
        existingNames: existing
      })
      expect(second.dateDir).toBe(first.dateDir)
      expect(second.zipName).toBe(`${backupSourceName(sourceDir)}-20261222-143025-2.zip`)
      writeFileSync(second.zipPath, 'fake archive 2')

      // 两份备份都在，第一份没被覆盖
      expect(existsSync(first.zipPath)).toBe(true)
      expect(readdirSync(first.dateDir).sort()).toEqual(
        ['src-20261222-143025-2.zip', 'src-20261222-143025.zip'].sort()
      )
    } finally {
      rmSync(targetDir, { recursive: true, force: true })
    }
  })
})
