import { afterEach, describe, expect, it } from 'vitest'
import type { DbHandle } from '../db/transaction'
import { AppError, normalizeSettings, resolveToolOpenMode, type SettingsPatch } from '@qizuo/plugin-sdk'
import { openAppDatabase } from '../db/database'
import { SettingsRepo } from '../repositories/settings-repo'
import { UsageRepo } from '../repositories/usage-repo'
import { SettingsStore, validateSettingsPatch } from './settings-store'
import { UsageService } from './usage-service'
import { NoticeService } from './notice-service'

const handles: DbHandle[] = []

async function freshDb(): Promise<DbHandle> {
  const { db } = await openAppDatabase({ dbPath: ':memory:' })
  handles.push(db)
  return db
}

afterEach(() => {
  while (handles.length > 0) {
    const db = handles.pop()
    try {
      db?.close()
    } catch {
      // ignore
    }
  }
})

describe('SettingsStore', () => {
  it('默认值：自启关 / 关闭到托盘开（关闭收到托盘）/ 通知开 / 提示音开 / 主题 light', async () => {
    const store = new SettingsStore(new SettingsRepo(await freshDb()))
    const s = store.get()
    expect(s.theme).toBe('light')
    expect(s.defaultOpenMode).toBe('window')
    expect(s.toolOpenModes).toEqual({})
    expect(s.restoreLastTool).toBe(true)
    expect(s.launchAtLogin).toBe(false)
    expect(s.closeToTray).toBe(true)
    expect(s.notificationsEnabled).toBe(true)
    expect(s.soundEnabled).toBe(true)
    expect(s.lastRunVersion).toBeNull()
    expect(s.trayHintShown).toBe(false)
    expect(s.pendingNotices).toEqual([])
    expect(s.shortcuts.toggleWindow).toBe('CommandOrControl+Shift+Q')
    expect(s.shortcuts.openSearch).toBe('CommandOrControl+K')
    expect(s.shortcuts.focusSearchOnShow).toBe(true)
  })

  it('v1 旧设置迁移：closeToTray 由旧默认 false 迁移为 true；v2 起尊重用户显式设置', () => {
    expect(normalizeSettings({ schemaVersion: 1, closeToTray: false }).closeToTray).toBe(true)
    expect(normalizeSettings({ closeToTray: false }).closeToTray).toBe(true)
    expect(normalizeSettings({ schemaVersion: 2, closeToTray: false }).closeToTray).toBe(false)
    expect(normalizeSettings({ schemaVersion: 2 }).closeToTray).toBe(true)
    expect(normalizeSettings({}).schemaVersion).toBe(2)
  })

  it('默认打开方式为独立窗口；单个工具可覆盖为当前工作区并可恢复默认', async () => {
    const store = new SettingsStore(new SettingsRepo(await freshDb()))
    expect(normalizeSettings({}).defaultOpenMode).toBe('window')
    expect(resolveToolOpenMode(store.get(), 'json-formatter')).toBe('window')
    store.patch({ toolOpenModes: { 'json-formatter': 'workspace' } })
    expect(store.get().toolOpenModes).toEqual({ 'json-formatter': 'workspace' })
    expect(resolveToolOpenMode(store.get(), 'json-formatter')).toBe('workspace')
    expect(resolveToolOpenMode(store.get(), 'todo-notes')).toBe('window')
    store.patch({ toolOpenModes: {} })
    expect(resolveToolOpenMode(store.get(), 'json-formatter')).toBe('window')
    expect(() => store.patch({ toolOpenModes: { 'json-formatter': 'tab' } as never })).toThrow(/toolOpenModes/)
    expect(() => store.patch({ toolOpenModes: { 'Bad ID': 'workspace' } })).toThrow(/插件 ID/)
  })

  it('patch 落库且新实例可读回', async () => {
    const db = await freshDb()
    const repo = new SettingsRepo(db)
    const store = new SettingsStore(repo)
    store.patch({ theme: 'dark', launchAtLogin: true, shortcuts: { focusSearchOnShow: false } })
    const again = new SettingsStore(repo)
    expect(again.get().theme).toBe('dark')
    expect(again.get().launchAtLogin).toBe(true)
    expect(again.get().shortcuts.focusSearchOnShow).toBe(false)
    expect(again.get().shortcuts.openSearch).toBe('CommandOrControl+K')
  })

  it('拒绝未知字段、非法类型与 main 私有字段', async () => {
    const store = new SettingsStore(new SettingsRepo(await freshDb()))
    expect(() => store.patch({ unknownField: 1 } as unknown as SettingsPatch)).toThrow(AppError)
    expect(() => store.patch({ theme: 'neon' } as unknown as SettingsPatch)).toThrow(/theme/)
    expect(() => store.patch({ launchAtLogin: 'yes' } as unknown as SettingsPatch)).toThrow(/launchAtLogin/)
    expect(() => store.patch({ lastRunVersion: '9.9.9' } as unknown as SettingsPatch)).toThrow(/lastRunVersion/)
    expect(() => store.patch({ pendingNotices: [] } as unknown as SettingsPatch)).toThrow(/pendingNotices/)
    expect(() => store.patch({ shortcuts: { openSearch: 'K' } as never, extra: 1 } as never)).toThrow()
    // 校验失败不得部分写入
    expect(store.get().theme).toBe('light')
  })

  it('validateSettingsPatch 合并嵌套对象不丢原值', async () => {
    const store = new SettingsStore(new SettingsRepo(await freshDb()))
    store.patch({ windowBounds: { w: 1200 } })
    expect(store.get().windowBounds.w).toBe(1200)
    expect(store.get().windowBounds.h).toBe(720)
    const next = validateSettingsPatch(store.get(), { shortcuts: { openSearch: 'CommandOrControl+J' } })
    expect(next.shortcuts.toggleWindow).toBe('CommandOrControl+Shift+Q')
    expect(next.shortcuts.openSearch).toBe('CommandOrControl+J')
  })

  it('onChange 广播、reset 恢复默认', async () => {
    const store = new SettingsStore(new SettingsRepo(await freshDb()))
    const seen: string[] = []
    const off = store.onChange((s) => seen.push(s.theme))
    store.patch({ theme: 'system' })
    store.reset()
    off()
    store.patch({ theme: 'dark' })
    expect(seen).toEqual(['system', 'light'])
    expect(store.get().theme).toBe('dark')
  })
})

describe('UsageService', () => {
  it('最近使用去重、按时间倒序、最多 8 条且不丢收藏', async () => {
    const service = new UsageService(new UsageRepo(await freshDb()))
    service.toggleFavorite('tool-1')
    for (let i = 1; i <= 10; i++) service.record(`tool-${i}`)
    service.record('tool-3')
    const state = service.state()
    expect(state.favorites).toEqual(['tool-1'])
    expect(state.recent.map((r) => r.id)).toEqual([
      'tool-3',
      'tool-10',
      'tool-9',
      'tool-8',
      'tool-7',
      'tool-6',
      'tool-5',
      'tool-4'
    ])
    expect(state.recent.some((r) => r.id === 'tool-1')).toBe(false)
    expect(state.favorites).toContain('tool-1')
  })

  it('收藏幂等切换与顺序：后收藏的排前', async () => {
    const service = new UsageService(new UsageRepo(await freshDb()))
    service.toggleFavorite('a')
    service.toggleFavorite('b')
    expect(service.state().favorites).toEqual(['b', 'a'])
    service.toggleFavorite('b')
    expect(service.state().favorites).toEqual(['a'])
    service.toggleFavorite('b')
    expect(service.state().favorites).toEqual(['b', 'a'])
  })

  it('clearRecent 只清最近、保留收藏与收藏顺序', async () => {
    const service = new UsageService(new UsageRepo(await freshDb()))
    service.toggleFavorite('a')
    service.record('a')
    service.record('b')
    const state = service.clearRecent()
    expect(state.recent).toEqual([])
    expect(state.favorites).toEqual(['a'])
  })

  it('rollback 恢复 record 前的状态', async () => {
    const service = new UsageService(new UsageRepo(await freshDb()))
    service.record('a')
    service.record('b')
    service.record('a')
    expect(service.state().recent[0]?.id).toBe('a')
    const rolled = service.rollback('a')
    expect(rolled.recent.map((r) => r.id)).toEqual(['b', 'a'])
    // 无历史记录的插件：rollback 后不出现
    service.record('c')
    const after = service.rollback('c')
    expect(after.recent.some((r) => r.id === 'c')).toBe(false)
  })
})

describe('NoticeService', () => {
  it('首次安装不产生 upgraded；版本变化生成一次；consume 幂等', async () => {
    const store = new SettingsStore(new SettingsRepo(await freshDb()))
    const notices = new NoticeService(store)

    expect(notices.checkUpgrade('1.0.0')).toBeNull()
    expect(store.get().lastRunVersion).toBe('1.0.0')
    expect(notices.list()).toEqual([])

    expect(notices.checkUpgrade('1.0.0')).toBeNull()

    const upgraded = notices.checkUpgrade('1.1.0')
    expect(upgraded?.kind).toBe('upgraded')
    expect(store.get().lastRunVersion).toBe('1.1.0')
    expect(notices.list()).toHaveLength(1)

    const id = upgraded?.id as string
    expect(notices.consume(id)).toBe(true)
    expect(notices.list()).toHaveLength(0)
    expect(notices.consume(id)).toBe(true)
  })

  it('损坏提示写入并去重', async () => {
    const store = new SettingsStore(new SettingsRepo(await freshDb()))
    const notices = new NoticeService(store)
    notices.recordDbRecovered('qizuo.corrupt-1.db')
    notices.recordDbRecovered('qizuo.corrupt-1.db')
    expect(notices.list()).toHaveLength(1)
    expect(notices.list()[0]?.backupFile).toBe('qizuo.corrupt-1.db')
  })
})
