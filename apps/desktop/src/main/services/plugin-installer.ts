import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  AppError,
  MSG,
  manifestErrorToImportMessage,
  validateManifest,
  type ImportResult,
  type PlatformKey,
  type ToolManifest
} from '@qizuo/plugin-sdk'
import { withTransaction, type DbHandle } from '../db/transaction'
import { copyDirRecursive } from '../shared/fs-copy'
import type { PluginsRepo } from '../repositories/plugins-repo'
import type { Logger } from '../shared/logger'
import type { PluginRegistry } from './plugin-registry'

export interface PluginInstallerDeps {
  db: DbHandle
  pluginsRepo: PluginsRepo
  registry: PluginRegistry
  userDataDir: string
  platform: PlatformKey
  logger: Logger
  /** 目录选择器（单测可注入；默认用系统对话框） */
  pickDirectory?: (title: string) => Promise<string | null>
}

/** 入口文件需要导出 mount（支持 `export [async] function mount`、`export const mount`、`export { mount }`） */
const ENTRY_EXPORT_MOUNT =
  /(?:^|\n)\s*export\s+(?:async\s+)?function\s+mount\b|(?:^|\n)\s*export\s+(?:const|let|var)\s+mount\b|(?:^|\n)\s*export\s*\{[^}]*\bmount\b/

/**
 * 本地插件安装器（T-3.02 / T-3.06）：
 * - 导入：选文件夹 → 校验 manifest.json + main.js → 复制到 <data>/plugins/<id>/ → 写 plugins 表（默认未信任、停用）
 * - 更新：同 ID 覆盖（先拷贝临时目录再替换，失败回滚旧目录）
 * - 删除：事务内清 plugins / permissions / auth_records / usage（可选 plugin_kv）+ 删除插件目录
 */
export class PluginInstaller {
  constructor(private readonly deps: PluginInstallerDeps) {}

  private async pick(title: string): Promise<string | null> {
    if (this.deps.pickDirectory) return this.deps.pickDirectory(title)
    const { dialog } = await import('electron')
    const result = await dialog.showOpenDialog({
      title,
      message: '请选择包含 manifest.json 的插件文件夹',
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0] ?? null
  }

  /** 读取并校验插件目录；失败抛带中文文案的 AppError */
  private readPluginDir(dir: string): ToolManifest {
    const manifestPath = join(dir, 'manifest.json')
    if (!existsSync(manifestPath)) {
      throw new AppError('VALIDATION_FAILED', MSG.IMPORT_STRUCTURE)
    }
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
    } catch {
      throw new AppError('VALIDATION_FAILED', MSG.IMPORT_STRUCTURE)
    }
    if (typeof raw !== 'object' || raw === null || (raw as { builtin?: unknown }).builtin !== false) {
      throw new AppError('VALIDATION_FAILED', MSG.IMPORT_STRUCTURE)
    }
    const checked = validateManifest(raw, { platform: this.deps.platform })
    if (!checked.ok) {
      const code =
        checked.code === 'PLATFORM_UNSUPPORTED'
          ? 'PLATFORM_UNSUPPORTED'
          : checked.code === 'DUPLICATE_ID'
            ? 'DUPLICATE_ID'
            : 'VALIDATION_FAILED'
      // 平台不匹配时把「仅支持哪个平台」带上，开发者能立刻定位原因
      const message =
        checked.code === 'PLATFORM_UNSUPPORTED'
          ? `${manifestErrorToImportMessage(checked.code)}（${checked.message.replace(/^该插件/, '')}）`
          : manifestErrorToImportMessage(checked.code)
      throw new AppError(code, message)
    }
    const entryPath = join(dir, 'main.js')
    let entryOk = false
    try {
      entryOk = existsSync(entryPath) && statSync(entryPath).isFile()
    } catch {
      entryOk = false
    }
    if (!entryOk) {
      throw new AppError('VALIDATION_FAILED', manifestErrorToImportMessage('ENTRY_MISSING'))
    }
    let source = ''
    try {
      source = readFileSync(entryPath, 'utf8')
    } catch {
      throw new AppError('VALIDATION_FAILED', manifestErrorToImportMessage('ENTRY_MISSING'))
    }
    if (!ENTRY_EXPORT_MOUNT.test(source)) {
      throw new AppError('VALIDATION_FAILED', manifestErrorToImportMessage('ENTRY_MISSING'))
    }
    return checked.manifest
  }

  private copyIntoPluginDir(srcDir: string, id: string): string {
    const pluginsRoot = join(this.deps.userDataDir, 'plugins')
    mkdirSync(pluginsRoot, { recursive: true })
    const staging = join(pluginsRoot, `.tmp-${id}-${Date.now()}`)
    const target = join(pluginsRoot, id)
    try {
      copyDirRecursive(srcDir, staging)
      renameSync(staging, target)
    } catch (err) {
      try {
        rmSync(staging, { recursive: true, force: true })
      } catch {
        // 忽略清理失败
      }
      if (existsSync(target)) {
        try {
          rmSync(target, { recursive: true, force: true })
        } catch {
          // 忽略
        }
      }
      throw new AppError('INTERNAL_ERROR', `导入失败：${err instanceof Error ? err.message : String(err)}`)
    }
    return target
  }

  async importPlugin(): Promise<ImportResult | null> {
    const dir = await this.pick('选择要导入的插件文件夹')
    if (!dir) return null
    const manifest = this.readPluginDir(dir)
    if (this.deps.registry.get(manifest.id)) {
      throw new AppError('DUPLICATE_ID', MSG.IMPORT_DUPLICATE)
    }
    // 表里无行但目录残留（异常中断）：直接清掉再导入
    const residual = join(this.deps.userDataDir, 'plugins', manifest.id)
    if (existsSync(residual)) {
      try {
        rmSync(residual, { recursive: true, force: true })
      } catch {
        throw new AppError('INTERNAL_ERROR', '导入失败：无法清理残留的插件目录')
      }
    }
    this.copyIntoPluginDir(dir, manifest.id)
    try {
      this.deps.pluginsRepo.upsert({
        id: manifest.id,
        kind: 'local',
        version: manifest.version,
        trusted: false,
        enabled: false,
        installPath: `plugins/${manifest.id}`
      })
      this.deps.logger.info('plugin-imported', `${manifest.id}@${manifest.version}`)
    } catch (err) {
      try {
        rmSync(residual, { recursive: true, force: true })
      } catch {
        // 忽略
      }
      throw err
    }
    const descriptor = this.deps.registry.get(manifest.id)
    if (!descriptor) throw new AppError('INTERNAL_ERROR', '插件导入后未能读取，请重试')
    return { descriptor, updated: false }
  }

  async updatePlugin(id: string): Promise<ImportResult | null> {
    const current = this.deps.registry.get(id)
    if (!current) throw new AppError('NOT_FOUND', '未找到该插件')
    if (current.kind !== 'local') throw new AppError('VALIDATION_FAILED', '内置工具不支持更新')
    const dir = await this.pick(`选择「${current.manifest.name}」的新版本文件夹`)
    if (!dir) return null
    const manifest = this.readPluginDir(dir)
    if (manifest.id !== id) {
      throw new AppError('VALIDATION_FAILED', '所选插件的 ID 与要更新的插件不一致')
    }
    const pluginsRoot = join(this.deps.userDataDir, 'plugins')
    const target = join(pluginsRoot, id)
    const staging = join(pluginsRoot, `.tmp-${id}-${Date.now()}`)
    const backup = join(pluginsRoot, `.old-${id}-${Date.now()}`)
    let movedOld = false
    try {
      mkdirSync(pluginsRoot, { recursive: true })
      copyDirRecursive(dir, staging)
      if (existsSync(target)) {
        renameSync(target, backup)
        movedOld = true
      }
      renameSync(staging, target)
    } catch (err) {
      try {
        rmSync(staging, { recursive: true, force: true })
      } catch {
        // 忽略
      }
      if (movedOld && !existsSync(target)) {
        try {
          renameSync(backup, target)
        } catch {
          // 忽略回滚失败
        }
      }
      throw new AppError('INTERNAL_ERROR', `更新失败：${err instanceof Error ? err.message : String(err)}`)
    }
    try {
      this.deps.pluginsRepo.upsert({
        id,
        kind: 'local',
        version: manifest.version,
        trusted: current.trusted,
        enabled: current.trusted ? current.enabled : false,
        installPath: `plugins/${id}`
      })
      this.deps.logger.info('plugin-updated', `${id}@${manifest.version}`)
    } catch (err) {
      // DB 写失败：回滚目录
      try {
        rmSync(target, { recursive: true, force: true })
        if (movedOld) renameSync(backup, target)
      } catch {
        // 忽略回滚失败
      }
      throw err
    }
    if (movedOld) {
      try {
        rmSync(backup, { recursive: true, force: true })
      } catch {
        // 忽略
      }
    }
    const descriptor = this.deps.registry.get(id)
    if (!descriptor) throw new AppError('INTERNAL_ERROR', '插件更新后未能读取，请重试')
    return { descriptor, updated: true }
  }

  async removePlugin(id: string, deleteData: boolean): Promise<void> {
    const current = this.deps.registry.get(id)
    if (!current) throw new AppError('NOT_FOUND', '未找到该插件')
    if (current.kind !== 'local') throw new AppError('VALIDATION_FAILED', '内置工具不可删除')
    withTransaction(this.deps.db, () => {
      this.deps.db.prepare('DELETE FROM permissions WHERE plugin_id = ?').run(id)
      this.deps.db.prepare('DELETE FROM auth_records WHERE plugin_id = ?').run(id)
      this.deps.db.prepare('DELETE FROM usage WHERE plugin_id = ?').run(id)
      if (deleteData) this.deps.db.prepare('DELETE FROM plugin_kv WHERE plugin_id = ?').run(id)
      this.deps.pluginsRepo.delete(id)
    })
    try {
      rmSync(join(this.deps.userDataDir, 'plugins', id), { recursive: true, force: true })
    } catch (err) {
      this.deps.logger.warn('plugin-remove-dir-failed', err)
    }
    this.deps.logger.info('plugin-removed', `${id} deleteData=${deleteData}`)
  }
}
