import { CATEGORY_LABELS, type PluginDescriptor } from '@qizuo/plugin-sdk'
import type { UsageState } from '@qizuo/plugin-sdk'

export interface ScoredTool {
  descriptor: PluginDescriptor
  score: number
}

/** 搜索评分：名称 100+ > alias 60 > 描述 40 > 分类 20；仅对已启用且平台支持的插件计分。 */
export function scoreTool(descriptor: PluginDescriptor, rawQuery: string): number {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return 0
  const m = descriptor.manifest
  const name = m.name.toLowerCase()
  if (name === query) return 120
  if (name.startsWith(query)) return 110
  if (name.includes(query)) return 100
  const aliases = (m.alias ?? []).map((a) => a.toLowerCase())
  if (aliases.some((a) => a === query)) return 70
  if (aliases.some((a) => a.includes(query))) return 60
  if (m.id.toLowerCase().includes(query)) return 50
  if (m.description.toLowerCase().includes(query)) return 40
  if (CATEGORY_LABELS[m.category].toLowerCase().includes(query)) return 20
  return 0
}

export function searchTools(plugins: PluginDescriptor[], rawQuery: string): PluginDescriptor[] {
  const query = rawQuery.trim()
  if (!query) return []
  return plugins
    .filter((p) => p.enabled && p.platformSupported)
    .map((descriptor) => ({ descriptor, score: scoreTool(descriptor, query) }))
    .filter((item) => item.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.descriptor.manifest.name.localeCompare(b.descriptor.manifest.name, 'zh-CN')
    )
    .map((item) => item.descriptor)
}

/**
 * 网格排序（纯函数）：收藏在前（按收藏顺序）→ 最近使用（按最近顺序）→ 名称。
 * 仅返回已启用且平台支持的插件。
 */
export function sortTools(plugins: PluginDescriptor[], usage: UsageState): PluginDescriptor[] {
  const enabled = plugins.filter((p) => p.enabled && p.platformSupported)
  const favRank = new Map(usage.favorites.map((id, index) => [id, index]))
  const recentRank = new Map(usage.recent.map((item, index) => [item.id, index]))
  return [...enabled].sort((a, b) => {
    const aFav = favRank.get(a.manifest.id)
    const bFav = favRank.get(b.manifest.id)
    if (aFav !== undefined || bFav !== undefined) {
      if (aFav === undefined) return 1
      if (bFav === undefined) return -1
      return aFav - bFav
    }
    const aRecent = recentRank.get(a.manifest.id)
    const bRecent = recentRank.get(b.manifest.id)
    if (aRecent !== undefined || bRecent !== undefined) {
      if (aRecent === undefined) return 1
      if (bRecent === undefined) return -1
      return aRecent - bRecent
    }
    return a.manifest.name.localeCompare(b.manifest.name, 'zh-CN')
  })
}

/** 某分类下数量（用于导航栏“无工具的分类不显示”） */
export function countByCategory(plugins: PluginDescriptor[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const p of plugins) {
    if (!p.enabled || !p.platformSupported) continue
    const key = p.manifest.category
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}
