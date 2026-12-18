import {
  CAPABILITY_IDS,
  TOOL_CATEGORIES,
  isCapabilityId,
  isToolCategory,
  type CapabilityId,
  type PlatformKey,
  type ToolCategory
} from './types'
import {
  PLUGIN_ID_PATTERN,
  SEMVER_PATTERN,
  describePlatforms,
  platformSupported,
  type CapabilityDecl,
  type ToolLayout,
  type ToolManifest
} from './manifest'
import { isMcpToolName, type JsonSchema, type McpDecl, type McpToolDecl } from './mcp'

export type ManifestErrorCode =
  | 'INVALID_STRUCTURE'
  | 'UNSUPPORTED_VERSION'
  | 'PLATFORM_UNSUPPORTED'
  | 'ENTRY_MISSING'
  | 'DUPLICATE_ID'

export interface ManifestValidationOk {
  ok: true
  manifest: ToolManifest
}

export interface ManifestValidationFail {
  ok: false
  code: ManifestErrorCode
  message: string
}

export type ManifestValidationResult = ManifestValidationOk | ManifestValidationFail

function structure(detail: string): ManifestValidationFail {
  return { ok: false, code: 'INVALID_STRUCTURE', message: `插件结构不合法：${detail}` }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkCapabilities(raw: unknown): { ok: true; list: CapabilityDecl[] } | ManifestValidationFail {
  if (!Array.isArray(raw)) return structure('capabilities 必须是数组')
  const list: CapabilityDecl[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) return structure('capabilities 项必须是对象')
    if (!isCapabilityId(item.id)) return structure(`未知能力 ${String(item.id)}`)
    if (seen.has(item.id)) return structure(`能力 ${item.id} 重复声明`)
    seen.add(item.id)
    if (typeof item.reason !== 'string' || item.reason.trim().length < 4) {
      return structure(`能力 ${item.id} 缺少用途说明（至少 4 个字符）`)
    }
    let methods: string[] | undefined
    if (item.methods !== undefined) {
      if (!Array.isArray(item.methods) || item.methods.some((m) => typeof m !== 'string')) {
        return structure(`能力 ${item.id} 的 methods 必须是字符串数组`)
      }
      methods = item.methods as string[]
    }
    list.push({ id: item.id as CapabilityId, reason: item.reason.trim(), ...(methods ? { methods } : {}) })
  }
  return { ok: true, list }
}

/**
 * 校验 MCP 声明：
 * - enabled=true 时必须至少声明 1 个工具；
 * - 工具名需符合 ^[a-z][a-z0-9_-]{1,63}$ 且不重复；
 * - inputSchema 必须是普通对象（浅校验关键字，交给 MCP 客户端解析）。
 */
function checkMcp(raw: unknown): { ok: true; decl?: McpDecl } | ManifestValidationFail {
  if (raw === undefined) return { ok: true }
  if (!isRecord(raw)) return structure('mcp 必须是对象')
  if (typeof raw.enabled !== 'boolean') return structure('mcp.enabled 必须是布尔值')

  let tools: McpToolDecl[] | undefined
  if (raw.tools !== undefined) {
    if (!Array.isArray(raw.tools)) return structure('mcp.tools 必须是数组')
    if (raw.tools.length > 32) return structure('mcp.tools 最多 32 个工具')
    const list: McpToolDecl[] = []
    const seen = new Set<string>()
    for (const item of raw.tools) {
      if (!isRecord(item)) return structure('mcp.tools 项必须是对象')
      if (!isMcpToolName(item.name)) {
        return structure(`MCP 工具名不合法：${String(item.name)}（需小写字母开头，仅含小写字母/数字/下划线/连字符）`)
      }
      if (seen.has(item.name)) return structure(`MCP 工具名重复：${item.name}`)
      seen.add(item.name)
      if (typeof item.description !== 'string' || item.description.trim().length < 4) {
        return structure(`MCP 工具 ${item.name} 缺少用途说明（至少 4 个字符）`)
      }
      let inputSchema: JsonSchema | undefined
      if (item.inputSchema !== undefined) {
        if (!isRecord(item.inputSchema)) return structure(`MCP 工具 ${item.name} 的 inputSchema 必须是对象`)
        inputSchema = item.inputSchema as JsonSchema
      }
      list.push({
        name: item.name,
        description: item.description.trim(),
        ...(inputSchema ? { inputSchema } : {})
      })
    }
    tools = list
  }

  if (raw.enabled === true && (!tools || tools.length === 0)) {
    return structure('mcp.enabled 为 true 时必须声明至少一个工具')
  }

  return { ok: true, decl: { enabled: raw.enabled, ...(tools ? { tools } : {}) } }
}

export function validateManifest(
  raw: unknown,
  opts: { platform?: PlatformKey } = {}
): ManifestValidationResult {
  if (!isRecord(raw)) return structure('manifest 必须是对象')

  const schemaVersion = raw.schemaVersion
  if (schemaVersion !== undefined && schemaVersion !== 1) {
    return { ok: false, code: 'UNSUPPORTED_VERSION', message: '该插件版本不受支持（需要 schemaVersion 1）' }
  }
  if (schemaVersion === undefined) return structure('缺少 schemaVersion')

  if (typeof raw.id !== 'string' || !PLUGIN_ID_PATTERN.test(raw.id)) {
    return structure('id 必须以小写字母开头，仅含小写字母/数字/连字符，长度 3~32')
  }
  if (typeof raw.name !== 'string' || raw.name.trim().length < 1 || raw.name.trim().length > 12) {
    return structure('name 必须为 1~12 个字符')
  }
  if (
    typeof raw.description !== 'string' ||
    raw.description.trim().length < 1 ||
    raw.description.trim().length > 24
  ) {
    return structure('description 必须为 1~24 个字符')
  }
  if (typeof raw.icon !== 'string' || raw.icon.trim().length === 0) {
    return structure('icon 不能为空')
  }
  if (!isToolCategory(raw.category)) return structure('category 不在允许的枚举内')
  if (typeof raw.version !== 'string' || !SEMVER_PATTERN.test(raw.version)) {
    return structure('version 必须符合 semver（如 1.0.0）')
  }
  if (typeof raw.author !== 'string' || raw.author.trim().length === 0) {
    return structure('author 不能为空')
  }

  let platforms: PlatformKey[] | 'all'
  if (raw.platforms === 'all') {
    platforms = 'all'
  } else if (
    Array.isArray(raw.platforms) &&
    raw.platforms.length > 0 &&
    raw.platforms.every((p) => p === 'win32' || p === 'darwin')
  ) {
    platforms = raw.platforms as PlatformKey[]
  } else {
    return structure('platforms 必须为 "all" 或 ["win32","darwin"] 的非空子集')
  }

  const caps = checkCapabilities(raw.capabilities)
  if (!caps.ok) return caps

  const mcp = checkMcp(raw.mcp)
  if (!mcp.ok) return mcp

  if (typeof raw.builtin !== 'boolean') return structure('builtin 必须是布尔值')

  let alias: string[] | undefined
  if (raw.alias !== undefined) {
    if (!Array.isArray(raw.alias) || raw.alias.length > 8) {
      return structure('alias 最多 8 项')
    }
    const ok = raw.alias.every((a) => typeof a === 'string' && a.length >= 1 && a.length <= 12)
    if (!ok) return structure('alias 每项必须为 1~12 个字符')
    alias = raw.alias as string[]
  }

  let standaloneWindow: boolean | undefined
  if (raw.standaloneWindow !== undefined) {
    if (typeof raw.standaloneWindow !== 'boolean') return structure('standaloneWindow 必须是布尔值')
    standaloneWindow = raw.standaloneWindow
  }

  let resetLabel: string | undefined
  if (raw.resetLabel !== undefined) {
    if (typeof raw.resetLabel !== 'string' || raw.resetLabel.length < 1 || raw.resetLabel.length > 8) {
      return structure('resetLabel 必须为 1~8 个字符')
    }
    resetLabel = raw.resetLabel
  }

  let layout: ToolLayout | undefined
  if (raw.layout !== undefined) {
    if (raw.layout !== 'page' && raw.layout !== 'fill') {
      return structure('layout 必须是 "page" 或 "fill"')
    }
    layout = raw.layout
  }

  const manifest: ToolManifest = {
    schemaVersion: 1,
    id: raw.id,
    name: raw.name.trim(),
    description: raw.description.trim(),
    icon: raw.icon.trim(),
    category: raw.category as ToolCategory,
    version: raw.version,
    author: raw.author.trim(),
    platforms,
    capabilities: caps.list,
    builtin: raw.builtin,
    ...(alias ? { alias } : {}),
    ...(standaloneWindow !== undefined ? { standaloneWindow } : {}),
    ...(layout ? { layout } : {}),
    ...(mcp.decl ? { mcp: mcp.decl } : {}),
    ...(resetLabel ? { resetLabel } : {})
  }

  if (opts.platform && !platformSupported(manifest, opts.platform)) {
    return {
      ok: false,
      code: 'PLATFORM_UNSUPPORTED',
      message: `该插件仅支持 ${describePlatforms(manifest.platforms).replace(/^仅 /, '')}`
    }
  }

  return { ok: true, manifest }
}

export function entryMissingError(): ManifestValidationFail {
  return { ok: false, code: 'ENTRY_MISSING', message: '插件缺少入口文件或未导出 mount 函数' }
}

export function duplicateIdError(): ManifestValidationFail {
  return { ok: false, code: 'DUPLICATE_ID', message: '已存在相同 ID 的插件' }
}

export function manifestErrorToImportMessage(code: ManifestErrorCode): string {
  switch (code) {
    case 'INVALID_STRUCTURE':
      return '导入失败：插件结构不合法'
    case 'UNSUPPORTED_VERSION':
      return '导入失败：插件版本不支持'
    case 'PLATFORM_UNSUPPORTED':
      return '导入失败：当前平台不支持该插件'
    case 'DUPLICATE_ID':
      return '导入失败：已存在同 ID 的插件（请先删除或改用更新覆盖）'
    case 'ENTRY_MISSING':
      return '导入失败：插件缺少入口文件或未导出 mount 函数'
  }
}

// 保留给外部按需校验枚举一致性（避免未使用告警）
export const KNOWN_CAPABILITIES: readonly CapabilityId[] = CAPABILITY_IDS
export const KNOWN_CATEGORIES: readonly ToolCategory[] = TOOL_CATEGORIES
