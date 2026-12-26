import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MSG,
  AppError,
  type CapabilityId,
  type ToolManifest
} from '@qizuo/plugin-sdk'
import { openAppDatabase } from '../db/database'
import { KvRepo } from '../repositories/kv-repo'
import { PermissionsRepo } from '../repositories/permissions-repo'
import { AuthRecordsRepo } from '../repositories/auth-records-repo'
import { PluginsRepo } from '../repositories/plugins-repo'
import { SettingsRepo } from '../repositories/settings-repo'
import { PluginStorage, KV_MAX_KEY_BYTES } from './plugin-storage'
import { PermissionService, type PermissionConfirmRequest } from './permission-service'
import { PluginRegistry } from './plugin-registry'
import { NotificationService, type NotificationHandle } from './notification-service'
import { SettingsStore } from './settings-store'
import { validateAccelerator } from './shortcut-service'
import { CapabilityDispatcher, type CapabilityHandlers } from '../capabilities'

const handles: Array<Awaited<ReturnType<typeof openAppDatabase>>> = []

async function freshDb() {
  const opened = await openAppDatabase({ dbPath: ':memory:' })
  handles.push(opened)
  return opened.db
}

afterEach(() => {
  while (handles.length > 0) {
    const opened = handles.pop()
    try {
      opened?.db.close()
    } catch {
      // ignore
    }
  }
})

const demoManifest: ToolManifest = {
  schemaVersion: 1,
  id: 'demo-tool',
  name: '演示工具',
  description: '用于测试的工具',
  icon: 'puzzle',
  category: 'dev',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [
    { id: 'storage', reason: '保存演示数据' },
    { id: 'file', reason: '打开本地文件' },
    { id: 'clipboard', reason: '读写剪贴板', methods: ['writeText'] },
    { id: 'notification', reason: '任务完成后通知' },
    { id: 'shell', reason: '打开外部链接' }
  ],
  builtin: true
}

describe('PluginStorage', () => {
  it('命名空间隔离、keys 有序、读写往返', async () => {
    const db = await freshDb()
    const storage = new PluginStorage({ db, kv: new KvRepo(db) })
    storage.set('plugin-a', 'greeting', { text: '你好' })
    storage.set('plugin-b', 'greeting', 'B 的数据')
    expect(storage.get('plugin-a', 'greeting')).toEqual({ text: '你好' })
    expect(storage.get('plugin-b', 'greeting')).toBe('B 的数据')
    storage.set('plugin-a', 'alpha', 1)
    storage.set('plugin-a', 'zeta', 2)
    expect(storage.keys('plugin-a')).toEqual(['alpha', 'greeting', 'zeta'])
    storage.remove('plugin-a', 'alpha')
    expect(storage.keys('plugin-a')).toEqual(['greeting', 'zeta'])
    storage.clear('plugin-a')
    expect(storage.keys('plugin-a')).toEqual([])
    expect(storage.get('plugin-b', 'greeting')).toBe('B 的数据')
  })

  it('单条上限 1MB（按 UTF-8 字节，中文每字 3 字节）且文案逐字一致', async () => {
    const db = await freshDb()
    const storage = new PluginStorage({ db, kv: new KvRepo(db) })
    // 超出 1MB 的中文文本
    const bigText = '中'.repeat(Math.ceil(KV_MAX_KEY_BYTES / 3) + 10)
    try {
      storage.set('plugin-a', 'big', bigText)
      expect.unreachable('应抛出超限错误')
    } catch (err) {
      expect(err).toBeInstanceOf(AppError)
      const e = err as AppError
      expect(e.code).toBe('VALIDATION_FAILED')
      expect(e.message).toBe(MSG.KV_ITEM_TOO_LARGE)
    }
    // 刚好在限制内（JSON 引号占 2 字节）
    const fitText = 'a'.repeat(KV_MAX_KEY_BYTES - 2)
    expect(() => storage.set('plugin-a', 'fit', fitText)).not.toThrow()
  })

  it('单插件总量 5MB：更新已有 key 先减旧值，不误判超限', async () => {
    const db = await freshDb()
    const storage = new PluginStorage({ db, kv: new KvRepo(db) })
    const chunk = 'x'.repeat(900 * 1024)
    for (let i = 0; i < 5; i++) storage.set('plugin-a', `k${i}`, chunk)
    // 更新已有 key 不应超限
    expect(() => storage.set('plugin-a', 'k0', chunk + 'y'.repeat(1000))).not.toThrow()
    // 新增第 6 个 key 超出 5MB 总量
    try {
      storage.set('plugin-a', 'k5', chunk)
      expect.unreachable('应抛出配额错误')
    } catch (err) {
      expect((err as AppError).code).toBe('VALIDATION_FAILED')
      expect((err as AppError).message).toBe(MSG.KV_QUOTA)
    }
    // clear 后配额恢复
    storage.clear('plugin-a')
    expect(() => storage.set('plugin-a', 'k0', chunk)).not.toThrow()
  })

  it('无法序列化的值抛 INVALID_ARG（undefined / 循环引用）', async () => {
    const db = await freshDb()
    const storage = new PluginStorage({ db, kv: new KvRepo(db) })
    expect(() => storage.set('plugin-a', 'u', undefined)).toThrow(AppError)
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(() => storage.set('plugin-a', 'c', circular)).toThrow(/序列化/)
  })
})

function makePermissionService(
  db: Awaited<ReturnType<typeof freshDb>>,
  confirmImpl: (req: PermissionConfirmRequest) => Promise<'allow' | 'deny'>,
  manifests: ToolManifest[] = [demoManifest]
) {
  const confirm = vi.fn(confirmImpl)
  const permissions = new PermissionsRepo(db)
  const authRecords = new AuthRecordsRepo(db)
  const service = new PermissionService({
    findManifest: (id) => manifests.find((m) => m.id === id) ?? null,
    permissions,
    authRecords,
    confirm
  })
  return { service, confirm, permissions, authRecords }
}

describe('PermissionService', () => {
  it('resolveCallerPluginId 双形态：独立窗口忽略载荷、主窗口取载荷、未知窗口拒绝', async () => {
    const db = await freshDb()
    const { service } = makePermissionService(db, async () => 'allow')
    expect(service.resolveCallerPluginId({ kind: 'tool', pluginId: 'bound-id' }, 'forged-id')).toBe('bound-id')
    expect(service.resolveCallerPluginId({ kind: 'main' }, 'claimed-id')).toBe('claimed-id')
    expect(() => service.resolveCallerPluginId(null, 'x')).toThrow(AppError)
    expect(() => service.resolveCallerPluginId({ kind: 'main' }, '')).toThrow(/插件 ID/)
  })

  it('未声明能力直接拒绝且不弹确认框', async () => {
    const db = await freshDb()
    const manifest: ToolManifest = { ...demoManifest, capabilities: [{ id: 'storage', reason: '保存数据' }] }
    const { service, confirm } = makePermissionService(db, async () => 'allow', [manifest])
    await expect(service.authorize({ kind: 'main' }, 'demo-tool', 'file', 'openFile')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED'
    })
    expect(confirm).not.toHaveBeenCalled()
  })

  it('methods 白名单外的方法被拒绝且不弹窗', async () => {
    const db = await freshDb()
    const { service, confirm } = makePermissionService(db, async () => 'allow')
    await expect(service.authorize({ kind: 'main' }, 'demo-tool', 'clipboard', 'readText')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED'
    })
    expect(confirm).not.toHaveBeenCalled()
  })

  it('非敏感能力直接授予并落库，不弹窗', async () => {
    const db = await freshDb()
    const { service, confirm, permissions } = makePermissionService(db, async () => 'allow')
    const id = await service.authorize({ kind: 'main' }, 'demo-tool', 'storage', 'set')
    expect(id).toBe('demo-tool')
    expect(confirm).not.toHaveBeenCalled()
    expect(permissions.isGranted('demo-tool', 'storage')).toBe(true)
  })

  it('敏感能力：弹一次确认，标题/正文/按钮文案与 MSG 一致；允许后落库不再弹', async () => {
    const db = await freshDb()
    const { service, confirm } = makePermissionService(db, async () => 'allow')
    await service.authorize({ kind: 'main' }, 'demo-tool', 'file', 'openFile')
    expect(confirm).toHaveBeenCalledTimes(1)
    const req = confirm.mock.calls[0]?.[0]
    expect(req?.message).toBe('“演示工具”想要使用文件读写')
    expect(req?.detail).toBe('用途：打开本地文件')
    expect(req?.allowLabel).toBe(MSG.PERM_ALLOW)
    expect(req?.denyLabel).toBe(MSG.PERM_DENY)
    await service.authorize({ kind: 'main' }, 'demo-tool', 'file', 'saveFile')
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('拒绝后仅本会话有效：同会话不再弹，重启（新实例）会再问；拒绝文案使用 MSG.PERM_DENIED', async () => {
    const db = await freshDb()
    const { service, confirm } = makePermissionService(db, async () => 'deny')
    await expect(service.authorize({ kind: 'main' }, 'demo-tool', 'file', 'openFile')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: '未授权文件读写，本次会话内该功能不可用；可在“工具管理 → 该工具详情”里重新授予'
    })
    await expect(service.authorize({ kind: 'main' }, 'demo-tool', 'file', 'openFile')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED'
    })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(service.list('demo-tool').some((r) => r.capability === 'file' && r.decision === 'denied')).toBe(true)

    // 模拟重启：新 PermissionService 实例不再持有会话拒绝集
    const second = makePermissionService(db, async () => 'allow')
    await second.service.authorize({ kind: 'main' }, 'demo-tool', 'file', 'openFile')
    expect(second.confirm).toHaveBeenCalledTimes(1)
  })

  it('撤回后再调用会重新弹确认', async () => {
    const db = await freshDb()
    const { service, confirm } = makePermissionService(db, async () => 'allow')
    await service.authorize({ kind: 'main' }, 'demo-tool', 'clipboard', 'writeText')
    expect(confirm).toHaveBeenCalledTimes(1)
    service.revoke('demo-tool', 'clipboard')
    await service.authorize({ kind: 'main' }, 'demo-tool', 'clipboard', 'writeText')
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('工具窗口使用窗口绑定 id（冒用载荷无效）', async () => {
    const db = await freshDb()
    const { service } = makePermissionService(db, async () => 'allow')
    const id = await service.authorize({ kind: 'tool', pluginId: 'demo-tool' }, 'other-tool', 'storage', 'set')
    expect(id).toBe('demo-tool')
  })

  it('只读探测方法（process.which）免弹窗放行', async () => {
    const db = await freshDb()
    const manifest: ToolManifest = {
      ...demoManifest,
      capabilities: [{ id: 'process', reason: '调用 7-Zip', methods: ['which', 'exec'] }]
    }
    const { service, confirm } = makePermissionService(db, async () => 'allow', [manifest])
    const id = await service.authorize({ kind: 'main' }, 'demo-tool', 'process', 'which')
    expect(id).toBe('demo-tool')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('只读探测不登记为已授权：同能力的执行方法仍需弹窗确认', async () => {
    const db = await freshDb()
    const manifest: ToolManifest = {
      ...demoManifest,
      capabilities: [{ id: 'process', reason: '调用 7-Zip', methods: ['which', 'exec'] }]
    }
    const { service, confirm, permissions } = makePermissionService(db, async () => 'allow', [manifest])
    await service.authorize({ kind: 'main' }, 'demo-tool', 'process', 'which')
    // 关键回归：which 放行后不得把整个 process 能力标记为已授权
    expect(permissions.isGranted('demo-tool', 'process')).toBe(false)
    await service.authorize({ kind: 'main' }, 'demo-tool', 'process', 'exec')
    expect(confirm).toHaveBeenCalledTimes(1)
  })
})

function fakeHandle(): NotificationHandle & { handlers: Record<string, () => void>; shown: boolean } {
  const handlers: Record<string, () => void> = {}
  return {
    handlers,
    shown: false,
    on(event, listener) {
      handlers[event] = listener
    },
    show() {
      this.shown = true
    }
  }
}

describe('NotificationService', () => {
  it('通知×提示音×silent 规则表', async () => {
    const db = await freshDb()
    const settings = new SettingsStore(new SettingsRepo(db))
    const handles: Array<ReturnType<typeof fakeHandle>> = []
    const onSound = vi.fn()
    const onFocus = vi.fn()
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const service = new NotificationService({
      settings,
      logger,
      factory: () => {
        const h = fakeHandle()
        handles.push(h)
        return h
      },
      onSound,
      onFocus
    })

    // 开/开：弹 + 响
    service.notify({ title: 'A' })
    expect(handles).toHaveLength(1)
    expect(handles[0]?.shown).toBe(true)
    expect(onSound).toHaveBeenCalledTimes(1)

    // 关通知/开提示音：不弹 + 仍响 + 记日志
    settings.patch({ notificationsEnabled: false })
    service.notify({ title: 'B' })
    expect(handles).toHaveLength(1)
    expect(onSound).toHaveBeenCalledTimes(2)
    expect(logger.info).toHaveBeenCalledWith('notify-suppressed', 'B')

    // 关通知/关提示音：不弹不响
    settings.patch({ soundEnabled: false })
    service.notify({ title: 'C' })
    expect(handles).toHaveLength(1)
    expect(onSound).toHaveBeenCalledTimes(2)

    // 开通知/关提示音：弹不响
    settings.patch({ notificationsEnabled: true })
    service.notify({ title: 'D' })
    expect(handles).toHaveLength(2)
    expect(onSound).toHaveBeenCalledTimes(2)

    // silent:true：不弹不响，记 notify-silent
    settings.patch({ soundEnabled: true })
    service.notify({ title: 'E', silent: true })
    expect(handles).toHaveLength(2)
    expect(onSound).toHaveBeenCalledTimes(2)
    expect(logger.info).toHaveBeenCalledWith('notify-silent', 'E')
  })

  it('点击通知触发聚焦并在 click 后释放引用；异常 show 只记日志', async () => {
    const db = await freshDb()
    const settings = new SettingsStore(new SettingsRepo(db))
    const onFocus = vi.fn()
    const handles: Array<ReturnType<typeof fakeHandle>> = []
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const service = new NotificationService({
      settings,
      logger,
      factory: () => {
        const h = fakeHandle()
        handles.push(h)
        return h
      },
      onSound: vi.fn(),
      onFocus
    })
    service.notify({ title: 'click me' })
    expect(service.liveCount()).toBe(1)
    handles[0]?.handlers.click?.()
    expect(onFocus).toHaveBeenCalledTimes(1)
    expect(service.liveCount()).toBe(0)

    const failing = new NotificationService({
      settings,
      logger,
      factory: () => ({
        on: () => undefined,
        show: () => {
          throw new Error('denied')
        }
      }),
      onSound: vi.fn(),
      onFocus
    })
    expect(() => failing.notify({ title: 'x' })).not.toThrow()
    expect(logger.warn).toHaveBeenCalledWith('notify-os-denied', expect.any(Error))
  })
})

describe('validateAccelerator', () => {
  const shortcuts = {
    toggleWindow: 'CommandOrControl+Shift+Q',
    openSearch: 'CommandOrControl+K',
    focusSearchOnShow: true,
    quickOpen: []
  }
  it('必须含修饰键；禁止 Esc/Tab/Enter；保留组合被拒', () => {
    expect(validateAccelerator({ scope: 'openSearch', accelerator: 'K' }, shortcuts).ok).toBe(false)
    expect(validateAccelerator({ scope: 'openSearch', accelerator: 'Alt+Escape' }, shortcuts).ok).toBe(false)
    expect(validateAccelerator({ scope: 'openSearch', accelerator: 'Alt+Tab' }, shortcuts).ok).toBe(false)
    expect(validateAccelerator({ scope: 'toggleWindow', accelerator: 'Alt+F4' }, shortcuts).ok).toBe(false)
  })
  it('与另一档快捷键冲突时拒绝并给出 conflictWith', () => {
    const res = validateAccelerator({ scope: 'openSearch', accelerator: 'CommandOrControl+Shift+Q' }, shortcuts)
    expect(res.ok).toBe(false)
    expect(res.conflictWith).toBe('toggleWindow')
    expect(res.message).toBe(MSG.SHORTCUT_TAKEN)
  })
  it('合法组合通过', () => {
    expect(validateAccelerator({ scope: 'toggleWindow', accelerator: 'Alt+Shift+Q' }, shortcuts).ok).toBe(true)
    expect(validateAccelerator({ scope: 'openSearch', accelerator: 'CommandOrControl+J' }, shortcuts).ok).toBe(true)
  })
})

describe('PluginRegistry', () => {
  it('内置默认启用且已信任；停用写库；本地未信任不可启用', async () => {
    const db = await freshDb()
    const repo = new PluginsRepo(db)
    const userDataDir = mkdtempSync(join(tmpdir(), 'qizuo-registry-'))
    try {
      const localDir = join(userDataDir, 'plugins', 'local-demo')
      mkdirSync(localDir, { recursive: true })
      writeFileSync(
        join(localDir, 'manifest.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'local-demo',
          name: '本地演示',
          description: '测试本地插件',
          icon: 'puzzle',
          category: 'other',
          version: '1.0.0',
          author: '测试',
          platforms: 'all',
          capabilities: [],
          builtin: false
        })
      )
      writeFileSync(join(localDir, 'main.js'), 'export function mount() {}')

      const registry = new PluginRegistry({
        builtinManifests: [demoManifest],
        pluginsRepo: repo,
        platform: 'win32',
        userDataDir
      })
      // 内置 1 个 + 磁盘目录里已存在但表里尚无行的 local-demo（按未启用/未信任列出）
      expect(registry.list()).toHaveLength(2)
      expect(registry.list().find((p) => p.kind === 'builtin')).toMatchObject({
        kind: 'builtin',
        enabled: true,
        trusted: true
      })
      const orphan = registry.list().find((p) => p.manifest.id === 'local-demo')
      expect(orphan?.kind).toBe('local')
      expect(orphan?.enabled).toBe(false)
      expect(orphan?.trusted).toBe(false)

      registry.setEnabled('demo-tool', false)
      expect(registry.get('demo-tool')?.enabled).toBe(false)
      expect(registry.setEnabled('demo-tool', true).enabled).toBe(true)

      repo.upsert({
        id: 'local-demo',
        kind: 'local',
        version: '1.0.0',
        trusted: false,
        enabled: false,
        installPath: 'plugins/local-demo'
      })
      const local = registry.get('local-demo')
      expect(local?.manifest.name).toBe('本地演示')
      expect(local?.missingFiles).toBeUndefined()
      expect(() => registry.setEnabled('local-demo', true)).toThrow(/信任/)
      registry.setTrusted('local-demo', true)
      expect(registry.setEnabled('local-demo', true).enabled).toBe(true)
      registry.setTrusted('local-demo', false)
      expect(registry.get('local-demo')?.enabled).toBe(false)

      // 插件入口被删除 → 文件缺失，禁止启用
      rmSync(join(localDir, 'main.js'))
      const broken = registry.get('local-demo')
      expect(broken?.missingFiles).toBe(true)
      expect(broken?.enabled).toBe(false)
      expect(() => registry.setEnabled('local-demo', true)).toThrow(/缺失/)
    } finally {
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })
  it('跨机器拷入的插件：磁盘有目录但表里无行 → 仍列出、置灰、未信任', async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'qizuo-orphan-'))
    try {
      // 模拟从 macOS 把「仅支持 macOS」的插件目录拷到 Windows，但没写 plugins 表
      const localDir = join(userDataDir, 'plugins', 'mac-only-demo')
      mkdirSync(localDir, { recursive: true })
      writeFileSync(
        join(localDir, 'manifest.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'mac-only-demo',
          name: '仅 Mac 示例',
          description: '仅支持 macOS 的插件',
          icon: 'puzzle',
          category: 'other',
          version: '1.0.0',
          author: '测试',
          platforms: ['darwin'],
          capabilities: [],
          builtin: false
        })
      )
      writeFileSync(join(localDir, 'main.js'), 'export function mount() {}')

      const repo = new PluginsRepo(await freshDb())
      const registry = new PluginRegistry({
        builtinManifests: [],
        pluginsRepo: repo,
        platform: 'win32',
        userDataDir
      })

      const descriptor = registry.get('mac-only-demo')
      expect(descriptor).not.toBeNull()
      expect(descriptor?.kind).toBe('local')
      expect(descriptor?.manifest.name).toBe('仅 Mac 示例')
      // 当前平台不支持 → 置灰（platformSupported=false）
      expect(descriptor?.platformSupported).toBe(false)
      // 未信任、未启用
      expect(descriptor?.trusted).toBe(false)
      expect(descriptor?.enabled).toBe(false)
      expect(descriptor?.installPath).toBe('plugins/mac-only-demo')
    } finally {
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })

  it('本地插件平台不支持：标记 platformSupported=false 且禁止启用', async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'qizuo-platform-'))
    try {
      const localDir = join(userDataDir, 'plugins', 'mac-only-demo')
      mkdirSync(localDir, { recursive: true })
      writeFileSync(
        join(localDir, 'manifest.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'mac-only-demo',
          name: '仅 Mac',
          description: '仅支持 macOS 的插件',
          icon: 'puzzle',
          category: 'other',
          version: '1.0.0',
          author: '测试',
          platforms: ['darwin'],
          capabilities: [],
          builtin: false
        })
      )
      writeFileSync(join(localDir, 'main.js'), 'export function mount() {}')

      const repo = new PluginsRepo(await freshDb())
      const registry = new PluginRegistry({
        builtinManifests: [],
        pluginsRepo: repo,
        platform: 'win32',
        userDataDir
      })
      repo.upsert({
        id: 'mac-only-demo',
        kind: 'local',
        version: '1.0.0',
        trusted: true,
        enabled: true,
        installPath: 'plugins/mac-only-demo'
      })

      const descriptor = registry.get('mac-only-demo')
      expect(descriptor?.platformSupported).toBe(false)
      // 平台不支持时即使表里 enabled=1 也视为未启用（R-48 置灰）
      expect(descriptor?.enabled).toBe(false)
      // 平台不支持时禁止启用
      expect(() => registry.setEnabled('mac-only-demo', true)).toThrow(/仅支持 macOS/)
    } finally {
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })

})

describe('CapabilityDispatcher', () => {
  function makeDispatcher(db: Awaited<ReturnType<typeof freshDb>>, handlersOverride: Partial<CapabilityHandlers> = {}) {
    const storage = new PluginStorage({ db, kv: new KvRepo(db) })
    const { service } = makePermissionService(db, async () => 'allow')
    const handlers: CapabilityHandlers = {
      openFile: vi.fn(async () => null),
      saveFile: vi.fn(async () => null),
      chooseSavePath: vi.fn(async () => null),
      selectPaths: vi.fn(async () => []),
      openDirectory: vi.fn(async () => null),
      listDirectory: vi.fn(async () => []),
      ensureDirectory: vi.fn(async () => true),
      renameFile: vi.fn(async () => ''),
      writeFileTo: vi.fn(async () => true),
      revealInFolder: vi.fn(async () => true),
      readClipboard: vi.fn(async () => 'clip'),
      writeClipboard: vi.fn(async () => undefined),
      writeClipboardImage: vi.fn(async () => undefined),
      notify: vi.fn(),
      openExternal: vi.fn(async () => undefined),
      openPath: vi.fn(async () => true),
      listBrowsers: vi.fn(async () => [{ id: 'default', name: '系统默认浏览器', isDefault: true }]),
      openExternalWith: vi.fn(async () => undefined),
      systemInfo: () => ({ platform: 'win32', appVersion: '0.1.0', locale: 'zh-CN', isPackaged: false }),
      snapshotScreen: async () => ({ captures: [] }),
      captureInteractive: vi.fn(async () => null),
      pickColor: vi.fn(async () => null),
      listMcpServers: async () => [],
      callMcpTool: async () => ({ content: [] }),
      whichExecutable: vi.fn(async () => null),
      execProcess: vi.fn(async () => ({ code: 0, stdout: '', stderr: '', timedOut: false })),
      execProgress: vi.fn(async () => ({ running: false, percent: -1, text: '' })),
      cancelProcess: vi.fn(async () => false),
      localHttpRequest: vi.fn(async () => ({ status: 200, body: '', headers: {} })),
      lanGetLocalInfo: vi.fn(async () => ({ hostname: 'test', ips: ['127.0.0.1'] })),
      lanShareState: vi.fn(async () => ({
        running: false,
        port: 0,
        token: '',
        urls: [],
        allowUpload: false,
        saveDir: '',
        shared: [],
        received: []
      })),
      lanStartShare: vi.fn(),
      lanStopShare: vi.fn(async () => undefined),
      lanDiscoverPeers: vi.fn(async () => []),
      lanSendToPeer: vi.fn(),
      iisExecScript: vi.fn(async () => ({ stdout: '', timedOut: false })),
      ...handlersOverride
    }
    const dispatcher = new CapabilityDispatcher({ permissions: service, storage, handlers })
    return { dispatcher, storage, handlers, permissions: service }
  }

  it('storage 通过能力入口读写，pluginId 以独立窗口绑定为准', async () => {
    const db = await freshDb()
    const { dispatcher, storage } = makeDispatcher(db)
    await dispatcher.invoke({ kind: 'tool', pluginId: 'demo-tool' }, {
      pluginId: 'forged',
      capability: 'storage',
      method: 'set',
      args: ['note', { a: 1 }]
    })
    expect(storage.get('demo-tool', 'note')).toEqual({ a: 1 })
    expect(storage.get('forged', 'note')).toBeUndefined()
    const value = await dispatcher.invoke({ kind: 'main' }, {
      pluginId: 'demo-tool',
      capability: 'storage',
      method: 'get',
      args: ['note']
    })
    expect(value).toEqual({ a: 1 })
  })

  it('shell 仅允许 http/https，拒绝 file://', async () => {
    const db = await freshDb()
    const { dispatcher, handlers } = makeDispatcher(db)
    expect(handlers.openExternal).not.toHaveBeenCalled()
    await expect(
      dispatcher.invoke({ kind: 'main' }, {
        pluginId: 'demo-tool',
        capability: 'shell',
        method: 'openExternal',
        args: ['file:///etc/passwd']
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })

    await dispatcher.invoke({ kind: 'main' }, {
      pluginId: 'demo-tool',
      capability: 'shell',
      method: 'openExternal',
      args: ['https://example.com/a']
    })
    expect(handlers.openExternal).toHaveBeenCalledWith('https://example.com/a')
  })

  it('未声明能力拒绝；notification 透传 silent', async () => {
    const db = await freshDb()
    const manifest: ToolManifest = { ...demoManifest, capabilities: [{ id: 'notification', reason: '完成时通知' }] }
    const storage = new PluginStorage({ db, kv: new KvRepo(db) })
    const { service } = makePermissionService(db, async () => 'allow', [manifest])
    const notify = vi.fn()
    const handlers: CapabilityHandlers = {
      openFile: vi.fn(async () => null),
      saveFile: vi.fn(async () => null),
      chooseSavePath: vi.fn(async () => null),
      selectPaths: vi.fn(async () => []),
      openDirectory: vi.fn(async () => null),
      listDirectory: vi.fn(async () => []),
      ensureDirectory: vi.fn(async () => true),
      renameFile: vi.fn(async () => ''),
      writeFileTo: vi.fn(async () => true),
      revealInFolder: vi.fn(async () => true),
      readClipboard: vi.fn(async () => ''),
      writeClipboard: vi.fn(async () => undefined),
      writeClipboardImage: vi.fn(async () => undefined),
      notify,
      openExternal: vi.fn(async () => undefined),
      openPath: vi.fn(async () => true),
      listBrowsers: vi.fn(async () => [{ id: 'default', name: '系统默认浏览器', isDefault: true }]),
      openExternalWith: vi.fn(async () => undefined),
      systemInfo: () => ({ platform: 'win32', appVersion: '0.1.0', locale: 'zh-CN', isPackaged: false }),
      snapshotScreen: async () => ({ captures: [] }),
      captureInteractive: vi.fn(async () => null),
      pickColor: vi.fn(async () => null),
      listMcpServers: async () => [],
      callMcpTool: async () => ({ content: [] }),
      whichExecutable: vi.fn(async () => null),
      execProcess: vi.fn(async () => ({ code: 0, stdout: '', stderr: '', timedOut: false })),
      execProgress: vi.fn(async () => ({ running: false, percent: -1, text: '' })),
      cancelProcess: vi.fn(async () => false),
      localHttpRequest: vi.fn(async () => ({ status: 200, body: '', headers: {} })),
      lanGetLocalInfo: vi.fn(async () => ({ hostname: 'test', ips: ['127.0.0.1'] })),
      lanShareState: vi.fn(async () => ({
        running: false,
        port: 0,
        token: '',
        urls: [],
        allowUpload: false,
        saveDir: '',
        shared: [],
        received: []
      })),
      lanStartShare: vi.fn(),
      lanStopShare: vi.fn(async () => undefined),
      lanDiscoverPeers: vi.fn(async () => []),
      lanSendToPeer: vi.fn(),
      iisExecScript: vi.fn(async () => ({ stdout: '', timedOut: false }))
    }
    const dispatcher = new CapabilityDispatcher({ permissions: service, storage, handlers })
    await dispatcher.invoke({ kind: 'main' }, {
      pluginId: 'demo-tool',
      capability: 'notification',
      method: 'notify',
      args: [{ title: '完成', body: '3 张', silent: true }]
    })
    expect(notify).toHaveBeenCalledWith({ title: '完成', body: '3 张', silent: true })

    const denied: CapabilityId = 'file'
    await expect(
      dispatcher.invoke({ kind: 'main' }, {
        pluginId: 'demo-tool',
        capability: denied,
        method: 'openFile',
        args: []
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
  })
})
