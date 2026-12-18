import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppError } from '@qizuo/plugin-sdk'
import { closeDatabase, openAppDatabase } from '../db/database'
import { PluginsRepo } from '../repositories/plugins-repo'
import { silentLogger } from '../shared/logger'
import { copyDirRecursive } from '../shared/fs-copy'
import { PluginInstaller } from './plugin-installer'
import { PluginRegistry } from './plugin-registry'

// 测试在 apps/desktop 下运行；示例插件位于仓库根 deploy/examples/sample-plugin
const SAMPLE_DIR = resolve(process.cwd(), '../../deploy/examples/sample-plugin')
const MAC_ONLY_SAMPLE_DIR = resolve(process.cwd(), '../../deploy/examples/sample-mac-only')

/**
 * 测试工作目录放在系统临时目录（工作区之外）：
 * 工作区内的删除会被系统的回收拦截延迟生效（existsSync 在 rmSync 后仍短暂为 true），
 * 会让「删除后校验」的断言读到幽灵文件；copyDirRecursive 为手写实现，跨盘复制安全。
 */
const TEST_ROOT = join(tmpdir(), 'qizuo-installer-tests')

interface Harness {
  root: string
  userDataDir: string
  srcDir: string
  db: Awaited<ReturnType<typeof openAppDatabase>>['db']
  repo: PluginsRepo
  registry: PluginRegistry
  installer: PluginInstaller
  setPick(dir: string | null): void
  cleanup(): void
}

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
  // 清理本次运行在仓库磁盘上留下的临时目录，避免 lint 扫到示例副本
  try {
    rmSync(TEST_ROOT, { recursive: true, force: true })
  } catch {
    // 忽略
  }
})

async function makeHarness(): Promise<Harness> {
  mkdirSync(TEST_ROOT, { recursive: true })
  const root = mkdtempSync(join(TEST_ROOT, 'qizuo-installer-'))
  const userDataDir = join(root, 'data')
  const srcDir = join(root, 'src-plugin')
  copyDirRecursive(SAMPLE_DIR, srcDir)
  const opened = await openAppDatabase({ dbPath: join(root, 'qizuo.db') })
  const repo = new PluginsRepo(opened.db)
  const registry = new PluginRegistry({ builtinManifests: [], pluginsRepo: repo, platform: 'win32', userDataDir })
  let pick: string | null = srcDir
  const installer = new PluginInstaller({
    db: opened.db,
    pluginsRepo: repo,
    registry,
    userDataDir,
    platform: 'win32',
    logger: silentLogger,
    pickDirectory: async () => pick
  })
  const cleanup = (): void => {
    closeDatabase(opened.db)
    rmSync(root, { recursive: true, force: true })
  }
  cleanups.push(cleanup)
  return {
    root,
    userDataDir,
    srcDir,
    db: opened.db,
    repo,
    registry,
    installer,
    setPick: (dir) => {
      pick = dir
    },
    cleanup
  }
}

describe('PluginInstaller', () => {
  it('导入示例插件：校验真实 manifest、复制目录、默认未信任停用', async () => {
    const h = await makeHarness()
    const result = await h.installer.importPlugin()
    expect(result).not.toBeNull()
    expect(result?.updated).toBe(false)
    expect(result?.descriptor.manifest.id).toBe('sample-note')
    expect(result?.descriptor.manifest.name).toBe('示例便签')
    expect(result?.descriptor.manifest.capabilities.map((c) => c.id)).toEqual(['storage', 'notification'])
    expect(result?.descriptor.kind).toBe('local')
    expect(result?.descriptor.trusted).toBe(false)
    expect(result?.descriptor.enabled).toBe(false)
    expect(result?.descriptor.missingFiles).toBeUndefined()
    expect(existsSync(join(h.userDataDir, 'plugins', 'sample-note', 'main.js'))).toBe(true)
    expect(existsSync(join(h.userDataDir, 'plugins', 'sample-note', 'manifest.json'))).toBe(true)
    expect(h.repo.get('sample-note')?.trusted).toBe(false)

    // 重复导入被拒绝
    await expect(h.installer.importPlugin()).rejects.toMatchObject({ code: 'DUPLICATE_ID' })

    // 未信任不可启用；信任后可启用
    expect(() => h.registry.setEnabled('sample-note', true)).toThrow(/信任/)
    h.registry.setTrusted('sample-note', true)
    expect(h.registry.setEnabled('sample-note', true).enabled).toBe(true)
  })

  it('取消选择文件夹返回 null，不写库', async () => {
    const h = await makeHarness()
    h.setPick(null)
    await expect(h.installer.importPlugin()).resolves.toBeNull()
    expect(h.repo.list()).toHaveLength(0)
  })

  it('导入失败映射：builtin/版本/平台/入口/结构', async () => {
    const h = await makeHarness()
    const manifestPath = join(h.srcDir, 'manifest.json')
    const original = readFileSync(manifestPath, 'utf8')

    writeFileSync(manifestPath, original.replace('"builtin": false', '"builtin": true'))
    await expect(h.installer.importPlugin()).rejects.toThrow(/结构不合法/)

    writeFileSync(manifestPath, original.replace('"schemaVersion": 1', '"schemaVersion": 2'))
    await expect(h.installer.importPlugin()).rejects.toThrow(/版本不支持/)

    writeFileSync(manifestPath, original.replace('"platforms": "all"', '"platforms": ["darwin"]'))
    await expect(h.installer.importPlugin()).rejects.toThrow(/当前平台不支持/)

    writeFileSync(manifestPath, original)
    writeFileSync(join(h.srcDir, 'main.js'), 'export const nope = 1\n')
    await expect(h.installer.importPlugin()).rejects.toThrow(/缺少入口文件或未导出 mount 函数/)

    rmSync(join(h.srcDir, 'main.js'))
    await expect(h.installer.importPlugin()).rejects.toThrow(/缺少入口文件或未导出 mount 函数/)

    rmSync(manifestPath)
    await expect(h.installer.importPlugin()).rejects.toThrow(/结构不合法/)

    expect(h.repo.list()).toHaveLength(0)
    expect(existsSync(join(h.userDataDir, 'plugins', 'sample-note'))).toBe(false)
  })

  it('更新插件：同 ID 覆盖、版本更新、保留信任与启用状态', async () => {
    const h = await makeHarness()
    await h.installer.importPlugin()
    h.registry.setTrusted('sample-note', true)
    h.registry.setEnabled('sample-note', true)

    const nextDir = join(h.root, 'next-plugin')
    copyDirRecursive(h.srcDir, nextDir)
    const manifestPath = join(nextDir, 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
    manifest.version = '1.1.0'
    manifest.name = '示例便签 Plus'
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    writeFileSync(join(nextDir, 'main.js'), 'export async function mount() { /* v1.1.0 */ }\n')

    h.setPick(nextDir)
    const result = await h.installer.updatePlugin('sample-note')
    expect(result?.updated).toBe(true)
    expect(result?.descriptor.manifest.version).toBe('1.1.0')
    expect(result?.descriptor.manifest.name).toBe('示例便签 Plus')
    expect(result?.descriptor.trusted).toBe(true)
    expect(result?.descriptor.enabled).toBe(true)
    expect(readFileSync(join(h.userDataDir, 'plugins', 'sample-note', 'main.js'), 'utf8')).toContain('v1.1.0')
    expect(h.repo.get('sample-note')?.version).toBe('1.1.0')

    // ID 不一致被拒绝
    const wrongDir = join(h.root, 'wrong-plugin')
    copyDirRecursive(h.srcDir, wrongDir)
    const wrongManifestPath = join(wrongDir, 'manifest.json')
    const wrongManifest = JSON.parse(readFileSync(wrongManifestPath, 'utf8')) as Record<string, unknown>
    wrongManifest.id = 'other-plugin'
    writeFileSync(wrongManifestPath, JSON.stringify(wrongManifest, null, 2))
    h.setPick(wrongDir)
    await expect(h.installer.updatePlugin('sample-note')).rejects.toThrow(/ID 与要更新的插件不一致/)
  })

  it('平台不匹配：仅 macOS 的插件在 Windows 上导入被拒绝，并提示仅支持 macOS', async () => {
    const h = await makeHarness()
    const macOnlyDir = join(h.root, 'mac-only')
    copyDirRecursive(MAC_ONLY_SAMPLE_DIR, macOnlyDir)
    h.setPick(macOnlyDir)

    await expect(h.installer.importPlugin()).rejects.toThrow(/当前平台不支持该插件（仅支持 macOS）/)

    // 失败后不应留下任何文件与数据库记录
    expect(h.repo.list()).toHaveLength(0)
    expect(existsSync(join(h.userDataDir, 'plugins', 'sample-mac-only'))).toBe(false)
  })

  it('移除插件：仅移除保留数据 / 连数据一起删除', async () => {
    const h = await makeHarness()
    await h.installer.importPlugin()
    h.db
      .prepare('INSERT INTO plugin_kv (plugin_id, key, value, updated_at) VALUES (?, ?, ?, ?)')
      .run('sample-note', 'sample-note', '{"text":"hello"}', Date.now())
    h.db
      .prepare(
        "INSERT INTO permissions (plugin_id, capability, decision, decided_at) VALUES (?, 'storage', 'granted', ?)"
      )
      .run('sample-note', Date.now())

    await h.installer.removePlugin('sample-note', false)
    expect(h.repo.get('sample-note')).toBeNull()
    expect(existsSync(join(h.userDataDir, 'plugins', 'sample-note'))).toBe(false)
    expect(
      (h.db.prepare('SELECT COUNT(*) AS c FROM plugin_kv WHERE plugin_id = ?').get('sample-note') as { c: number }).c
    ).toBe(1)
    expect(
      (h.db.prepare('SELECT COUNT(*) AS c FROM permissions WHERE plugin_id = ?').get('sample-note') as { c: number }).c
    ).toBe(0)

    // 重装同 ID 插件：数据仍在；再次以 deleteData=true 移除则清空
    await h.installer.importPlugin()
    await h.installer.removePlugin('sample-note', true)
    expect(
      (h.db.prepare('SELECT COUNT(*) AS c FROM plugin_kv WHERE plugin_id = ?').get('sample-note') as { c: number }).c
    ).toBe(0)
    await expect(h.installer.removePlugin('sample-note', false)).rejects.toThrow(AppError)
  })
})
