import { existsSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { PLUGIN_ID_PATTERN } from '@qizuo/plugin-sdk'

/** qizuo-plugin:// 仅放行的资源类型（按规格 T-3.01） */
const MIME_BY_EXT: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8'
}

export interface PluginAssetResult {
  ok: boolean
  status: number
  filePath?: string
  mime?: string
}

/**
 * 把 qizuo-plugin://<pluginId>/<relPath> 解析到 <data>/plugins/<pluginId>/<relPath>。
 * 纯函数（不依赖 Electron），便于单测路径穿越与扩展名白名单。
 */
export function resolvePluginAsset(pluginsRoot: string, urlText: string): PluginAssetResult {
  let url: URL
  try {
    url = new URL(urlText)
  } catch {
    return { ok: false, status: 400 }
  }
  if (url.protocol !== 'qizuo-plugin:') return { ok: false, status: 400 }
  const id = url.hostname
  if (!PLUGIN_ID_PATTERN.test(id)) return { ok: false, status: 403 }
  let rel: string
  try {
    rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
  } catch {
    return { ok: false, status: 400 }
  }
  if (!rel || rel.includes('\0')) return { ok: false, status: 404 }
  const root = resolve(pluginsRoot, id)
  const target = resolve(join(root, rel))
  // 路径穿越防护：解析后的绝对路径必须仍在插件根目录内
  if (target !== root && !target.startsWith(root + sep)) return { ok: false, status: 403 }
  const mime = MIME_BY_EXT[extname(target).toLowerCase()]
  if (!mime) return { ok: false, status: 403 }
  try {
    if (!existsSync(target) || !statSync(target).isFile()) return { ok: false, status: 404 }
  } catch {
    return { ok: false, status: 404 }
  }
  return { ok: true, status: 200, filePath: target, mime }
}
