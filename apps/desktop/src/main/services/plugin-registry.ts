import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AppError,
  describePlatforms,
  platformSupported,
  validateManifest,
  type PlatformKey,
  type PluginDescriptor,
  type PluginStateRecord,
  type ToolManifest
} from '@qizuo/plugin-sdk'
import type { PluginsRepo } from '../repositories/plugins-repo'

export interface PluginRegistryDeps {
  builtinManifests: ToolManifest[]
  pluginsRepo: PluginsRepo
  platform: PlatformKey
  userDataDir: string
}

/** 内置 manifest + 本地插件（真实 manifest.json）合并为统一 PluginDescriptor 列表。 */
export class PluginRegistry {
  private readonly builtinMap: Map<string, ToolManifest>

  constructor(private readonly deps: PluginRegistryDeps) {
    this.builtinMap = new Map(deps.builtinManifests.map((m) => [m.id, m]))
  }

  list(): PluginDescriptor[] {
    const result: PluginDescriptor[] = []
    const rows = this.deps.pluginsRepo.list()
    const seen = new Set<string>()

    for (const manifest of this.builtinMap.values()) {
      const row = rows.find((r) => r.id === manifest.id)
      seen.add(manifest.id)
      result.push({
        manifest,
        kind: 'builtin',
        enabled: row ? row.enabled : true,
        trusted: true,
        platformSupported: platformSupported(manifest, this.deps.platform)
      })
    }

    for (const row of rows) {
      if (seen.has(row.id) || row.kind !== 'local') continue
      const { manifest, missingFiles } = this.readLocalManifest(row)
      result.push({
        manifest,
        kind: 'local',
        enabled: !missingFiles && row.enabled && row.trusted && platformSupported(manifest, this.deps.platform),
        trusted: row.trusted,
        platformSupported: platformSupported(manifest, this.deps.platform),
        installPath: row.installPath,
        updatedAt: row.updatedAt,
        ...(missingFiles ? { missingFiles: true } : {})
      })
    }

    // 磁盘目录存在但表里无行（手工拷入 / 跨机器同步 / 导入中断）：
    // T-3.03 要求仍要列出并按「未启用、未信任」处理，而不是悄悄消失。
    // 这样从 macOS 拷到 Windows 的仅 macOS 插件会显示为「仅支持 macOS」并置灰。
    for (const dirName of this.scanPluginDirs()) {
      if (seen.has(dirName)) continue
      const dir = join(this.pluginRoot(), dirName)
      const manifestPath = join(dir, 'manifest.json')
      if (!existsSync(manifestPath) || !existsSync(join(dir, 'main.js'))) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
      } catch {
        continue
      }
      // 不按当前平台过滤：平台不支持的插件也要显示出来并说明原因
      const checked = validateManifest(parsed)
      if (!checked.ok) continue
      const manifest: ToolManifest = { ...checked.manifest, builtin: false }
      seen.add(manifest.id)
      result.push({
        manifest,
        kind: 'local',
        enabled: false,
        trusted: false,
        platformSupported: platformSupported(manifest, this.deps.platform),
        installPath: `plugins/${dirName}`
      })
    }

    return result.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'zh-CN'))
  }

  /** 从插件目录读取真实 manifest.json 并校验；目录/入口/manifest 异常时以占位描述符显示为“文件缺失” */
  private readLocalManifest(row: PluginStateRecord): { manifest: ToolManifest; missingFiles: boolean } {
    const fallback: ToolManifest = {
      schemaVersion: 1,
      id: row.id,
      name: row.id,
      description: '插件文件缺失',
      icon: 'puzzle',
      category: 'other',
      version: row.version,
      author: '本地',
      platforms: 'all',
      capabilities: [],
      builtin: false
    }
    try {
      const dir = join(this.deps.userDataDir, row.installPath || `plugins/${row.id}`)
      const manifestPath = join(dir, 'manifest.json')
      if (!existsSync(manifestPath) || !existsSync(join(dir, 'main.js'))) {
        return { manifest: fallback, missingFiles: true }
      }
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
      const checked = validateManifest(parsed)
      if (!checked.ok) return { manifest: fallback, missingFiles: true }
      return { manifest: { ...checked.manifest, builtin: false }, missingFiles: false }
    } catch {
      return { manifest: fallback, missingFiles: true }
    }
  }

  /** 本地插件根目录（<数据目录>/plugins） */
  private pluginRoot(): string {
    return join(this.deps.userDataDir, 'plugins')
  }

  /** 扫描插件目录下的子目录名（忽略临时目录 .tmp- / .old-） */
  private scanPluginDirs(): string[] {
    try {
      if (!existsSync(this.pluginRoot())) return []
      return readdirSync(this.pluginRoot(), { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
    } catch {
      return []
    }
  }

  get(id: string): PluginDescriptor | null {
    return this.list().find((p) => p.manifest.id === id) ?? null
  }

  getManifest(id: string): ToolManifest | null {
    return this.get(id)?.manifest ?? null
  }

  setEnabled(id: string, enabled: boolean): PluginDescriptor {
    const descriptor = this.get(id)
    if (!descriptor) throw new AppError('NOT_FOUND', '未找到该插件')
    if (descriptor.kind === 'local' && enabled && descriptor.missingFiles) {
      throw new AppError('VALIDATION_FAILED', '插件文件缺失，无法启用；请重新导入或移除')
    }
    if (descriptor.kind === 'local' && enabled && !descriptor.trusted) {
      throw new AppError('PERMISSION_DENIED', '请先在详情页勾选“我已了解风险并信任该插件”')
    }
    // R-48：当前平台不支持的插件不可启用
    if (enabled && !descriptor.platformSupported) {
      throw new AppError('PLATFORM_UNSUPPORTED', `该插件仅支持 ${describePlatforms(descriptor.manifest.platforms).replace(/^仅 /, '')}`)
    }
    this.deps.pluginsRepo.upsert({
      id,
      kind: descriptor.kind,
      version: descriptor.manifest.version,
      trusted: descriptor.kind === 'builtin' ? true : descriptor.trusted,
      enabled,
      installPath: descriptor.installPath ?? ''
    })
    return { ...descriptor, enabled }
  }

  setTrusted(id: string, trusted: boolean): void {
    const descriptor = this.get(id)
    if (!descriptor) throw new AppError('NOT_FOUND', '未找到该插件')
    if (descriptor.kind !== 'local') return
    this.deps.pluginsRepo.upsert({
      id,
      kind: 'local',
      version: descriptor.manifest.version,
      trusted,
      enabled: trusted ? descriptor.enabled : false,
      installPath: descriptor.installPath ?? ''
    })
  }
}
