import type { CapabilityId, PlatformKey, ToolCategory } from './types'
import type { McpDecl } from './mcp'

export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9-]{2,31}$/
export const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/**
 * 工具内容区的布局方式：
 * - `page`（默认）：内容区随页面一起滚动，适合表单类工具；
 * - `fill`：内容区撑满可用高度，滚动由插件内部自行管理（大纲/正文分栏滚动）。
 */
export type ToolLayout = 'page' | 'fill'

export interface CapabilityDecl {
  id: CapabilityId
  /** 用途说明，展示在详情页与授权确认框，必填，≥4 个字符 */
  reason: string
  /** 可选：只申请部分方法 */
  methods?: string[]
}

export interface ToolManifest {
  schemaVersion: 1
  /** ^[a-z][a-z0-9-]{2,31}$，全局唯一；内置插件目录名 = id */
  id: string
  /** 1~12 个字符 */
  name: string
  /** 1~24 个字符 */
  description: string
  /** 内置：图标名（由 @qizuo/ui 的 resolveIcon 映射到 xicons）；本地：相对路径（如 icon.svg） */
  icon: string
  category: ToolCategory
  /** semver */
  version: string
  author: string
  platforms: PlatformKey[] | 'all'
  capabilities: CapabilityDecl[]
  builtin: boolean
  alias?: string[]
  standaloneWindow?: boolean
  /** 内容区布局方式（默认 `page`） */
  layout?: ToolLayout
  /**
   * MCP 支持声明（可选）。
   * - 声明 `mcp.enabled = true` 表示该插件的能力会被注册成 MCP 工具，外部客户端可直接调用；
   * - 省略或 enabled=false 表示该插件不参与 MCP。
   */
  mcp?: McpDecl
  /** 底部重置按钮文案（≤8 字）；不能替换页头与「⋯」菜单 */
  resetLabel?: string
}

export interface PluginDescriptor {
  manifest: ToolManifest
  kind: 'builtin' | 'local'
  enabled: boolean
  trusted: boolean
  platformSupported: boolean
  installPath?: string
  /** 本地插件最近更新时间（用于模块缓存破坏：版本号未变时覆盖更新也能生效） */
  updatedAt?: number
  /** 本地插件目录或入口文件缺失（损坏/被手动删除） */
  missingFiles?: boolean
}

export interface ImportResult {
  descriptor: PluginDescriptor
  updated: boolean
}

export function platformSupported(manifest: ToolManifest, platform: PlatformKey): boolean {
  return manifest.platforms === 'all' || manifest.platforms.includes(platform)
}

/** 平台中文名（详情页 / 导入失败提示 / 开发指南统一口径） */
export const PLATFORM_LABELS: Record<PlatformKey, string> = {
  win32: 'Windows',
  darwin: 'macOS'
}

/**
 * 平台声明的中文描述：
 * - 'all' / ['win32','darwin'] → 「Windows / macOS」
 * - ['win32'] → 「仅 Windows」
 * - ['darwin'] → 「仅 macOS」
 */
export function describePlatforms(platforms: PlatformKey[] | 'all'): string {
  if (platforms === 'all') return 'Windows / macOS'
  if (platforms.length === 0) return '未声明'
  const first = platforms[0]
  if (platforms.length === 1 && first) return `仅 ${PLATFORM_LABELS[first]}`
  return platforms.map((p) => PLATFORM_LABELS[p]).join(' / ')
}

/**
 * 判断平台声明是否覆盖全部受支持平台。
 * 开发插件时用于自检：若只支持一个平台，入口应做平台判断并在不支持的平台给出提示。
 */
export function coversAllPlatforms(platforms: PlatformKey[] | 'all'): boolean {
  return platforms === 'all' || (platforms.includes('win32') && platforms.includes('darwin'))
}
