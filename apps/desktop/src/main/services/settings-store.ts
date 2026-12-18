import {
  AppError,
  PLUGIN_ID_PATTERN,
  SETTINGS_PATCH_KEYS,
  createDefaultSettings,
  isMcpServerConfig,
  normalizeSettings,
  type McpServerConfig,
  type OpenMode,
  type Settings,
  type SettingsPatch,
  type Shortcuts,
  type WindowBounds
} from '@qizuo/plugin-sdk'
import type { SettingsRepo } from '../repositories/settings-repo'

export type SettingsListener = (settings: Settings) => void

const THEMES = ['light', 'dark', 'system']
const OPEN_MODES = ['workspace', 'window']
const CARD_VIEWS = ['grid', 'list']
const SHORTCUT_KEYS = ['toggleWindow', 'openSearch', 'focusSearchOnShow', 'quickOpen']
const BOUNDS_KEYS = ['x', 'y', 'w', 'h', 'maximized']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(detail: string): AppError {
  return new AppError('INVALID_ARG', `参数不合法：${detail}`)
}

/** 校验并合并 shortcuts 部分字段 */
function mergeShortcuts(current: Shortcuts, patch: unknown): Shortcuts {
  if (!isRecord(patch)) throw invalid('shortcuts 必须是对象')
  for (const key of Object.keys(patch)) {
    if (!SHORTCUT_KEYS.includes(key)) throw invalid(`不支持的快捷键字段 ${key}`)
  }
  const next: Shortcuts = { ...current }
  if (patch.toggleWindow !== undefined) {
    if (typeof patch.toggleWindow !== 'string' || patch.toggleWindow.trim() === '') {
      throw invalid('toggleWindow 必须是非空字符串')
    }
    next.toggleWindow = patch.toggleWindow
  }
  if (patch.openSearch !== undefined) {
    if (typeof patch.openSearch !== 'string' || patch.openSearch.trim() === '') {
      throw invalid('openSearch 必须是非空字符串')
    }
    next.openSearch = patch.openSearch
  }
  if (patch.focusSearchOnShow !== undefined) {
    if (typeof patch.focusSearchOnShow !== 'boolean') throw invalid('focusSearchOnShow 必须是布尔值')
    next.focusSearchOnShow = patch.focusSearchOnShow
  }
  if (patch.quickOpen !== undefined) {
    if (!Array.isArray(patch.quickOpen) || patch.quickOpen.some((v) => typeof v !== 'string')) {
      throw invalid('quickOpen 必须是字符串数组')
    }
    next.quickOpen = [...(patch.quickOpen as string[])]
  }
  return next
}

function mergeBounds(current: WindowBounds, patch: unknown): WindowBounds {
  if (!isRecord(patch)) throw invalid('windowBounds 必须是对象')
  for (const key of Object.keys(patch)) {
    if (!BOUNDS_KEYS.includes(key)) throw invalid(`不支持的窗口字段 ${key}`)
  }
  const next: WindowBounds = { ...current }
  for (const key of ['x', 'y'] as const) {
    if (patch[key] !== undefined) {
      if (typeof patch[key] !== 'number' || !Number.isFinite(patch[key])) throw invalid(`${key} 必须是数字`)
      next[key] = patch[key] as number
    }
  }
  for (const key of ['w', 'h'] as const) {
    if (patch[key] !== undefined) {
      if (typeof patch[key] !== 'number' || !Number.isFinite(patch[key])) throw invalid(`${key} 必须是数字`)
      next[key] = patch[key] as number
    }
  }
  if (patch.maximized !== undefined) {
    if (typeof patch.maximized !== 'boolean') throw invalid('maximized 必须是布尔值')
    next.maximized = patch.maximized
  }
  return next
}

/** 校验外部 MCP server 配置列表（整体覆盖式写入） */
function mergeMcpServers(raw: unknown): McpServerConfig[] {
  if (!Array.isArray(raw)) throw invalid('mcpServers 必须是数组')
  if (raw.length > 20) throw invalid('外部 MCP server 最多 20 个')
  const seen = new Set<string>()
  const list: McpServerConfig[] = []
  for (const item of raw) {
    if (!isMcpServerConfig(item)) throw invalid('外部 MCP server 配置不合法')
    if (seen.has(item.id)) throw invalid(`外部 MCP server ID 重复：${item.id}`)
    seen.add(item.id)
    list.push({
      id: item.id,
      name: item.name.trim(),
      transport: 'stdio',
      command: item.command.trim(),
      args: [...item.args],
      ...(item.env ? { env: { ...item.env } } : {}),
      enabled: item.enabled
    })
  }
  return list
}

/** settings:patch 校验：只允许白名单字段，任何未知字段或类型错误都拒绝整次写入。 */
export function validateSettingsPatch(current: Settings, rawPatch: unknown): Settings {
  if (!isRecord(rawPatch)) throw invalid('设置内容必须是对象')
  for (const key of Object.keys(rawPatch)) {
    if (!SETTINGS_PATCH_KEYS.includes(key)) throw invalid(`不支持的设置字段 ${key}`)
  }
  const next: Settings = {
    ...current,
    shortcuts: { ...current.shortcuts, quickOpen: [...current.shortcuts.quickOpen] },
    windowBounds: { ...current.windowBounds },
    toolOpenModes: { ...current.toolOpenModes },
    pendingNotices: current.pendingNotices.map((n) => ({ ...n })),
    mcpServers: current.mcpServers.map((s) => ({ ...s, args: [...s.args] }))
  }

  const p = rawPatch as Record<string, unknown>
  if (p.theme !== undefined) {
    if (typeof p.theme !== 'string' || !THEMES.includes(p.theme)) throw invalid('theme 取值不合法')
    next.theme = p.theme as Settings['theme']
  }
  if (p.defaultOpenMode !== undefined) {
    if (typeof p.defaultOpenMode !== 'string' || !OPEN_MODES.includes(p.defaultOpenMode)) {
      throw invalid('defaultOpenMode 取值不合法')
    }
    next.defaultOpenMode = p.defaultOpenMode as Settings['defaultOpenMode']
  }
  if (p.toolOpenModes !== undefined) {
    if (!isRecord(p.toolOpenModes)) throw invalid('toolOpenModes 必须是对象')
    const map: Record<string, OpenMode> = {}
    for (const [id, mode] of Object.entries(p.toolOpenModes)) {
      if (!PLUGIN_ID_PATTERN.test(id)) throw invalid(`toolOpenModes 的插件 ID 不合法：${id}`)
      if (mode !== 'workspace' && mode !== 'window') throw invalid('toolOpenModes 取值不合法')
      map[id] = mode
    }
    next.toolOpenModes = map
  }
  if (p.cardView !== undefined) {
    if (typeof p.cardView !== 'string' || !CARD_VIEWS.includes(p.cardView)) throw invalid('cardView 取值不合法')
    next.cardView = p.cardView as Settings['cardView']
  }
  if (p.restoreLastTool !== undefined) {
    if (typeof p.restoreLastTool !== 'boolean') throw invalid('restoreLastTool 必须是布尔值')
    next.restoreLastTool = p.restoreLastTool
  }
  if (p.lastToolId !== undefined) {
    if (p.lastToolId !== null && typeof p.lastToolId !== 'string') throw invalid('lastToolId 必须是字符串或 null')
    next.lastToolId = p.lastToolId
  }
  if (p.shortcuts !== undefined) next.shortcuts = mergeShortcuts(current.shortcuts, p.shortcuts)
  if (p.windowBounds !== undefined) next.windowBounds = mergeBounds(current.windowBounds, p.windowBounds)
  for (const key of ['launchAtLogin', 'closeToTray', 'notificationsEnabled', 'soundEnabled'] as const) {
    if (p[key] !== undefined) {
      if (typeof p[key] !== 'boolean') throw invalid(`${key} 必须是布尔值`)
      next[key] = p[key] as boolean
    }
  }
  if (p.mcpServers !== undefined) next.mcpServers = mergeMcpServers(p.mcpServers)
  return next
}

export class SettingsStore {
  private current: Settings
  private readonly listeners = new Set<SettingsListener>()

  constructor(private readonly repo: SettingsRepo) {
    const stored = repo.read()
    this.current = stored ?? createDefaultSettings()
    if (!stored) this.repo.write(this.current)
  }

  get(): Settings {
    return this.current
  }

  onChange(listener: SettingsListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private commit(next: Settings): Settings {
    const normalized = normalizeSettings(next)
    this.repo.write(normalized)
    this.current = normalized
    for (const listener of this.listeners) {
      try {
        listener(this.current)
      } catch {
        // 监听器异常不影响写入结果
      }
    }
    return this.current
  }

  /** renderer 经 settings:patch 调用：白名单 + 类型校验 */
  patch(rawPatch: SettingsPatch | unknown): Settings {
    const next = validateSettingsPatch(this.current, rawPatch)
    return this.commit(next)
  }

  /** main 内部写（如 pendingNotices / lastRunVersion / trayHintShown / 窗口 bounds） */
  patchInternal(partial: Partial<Settings>): Settings {
    return this.commit({ ...this.current, ...partial })
  }

  reset(): Settings {
    return this.commit(createDefaultSettings())
  }
}
