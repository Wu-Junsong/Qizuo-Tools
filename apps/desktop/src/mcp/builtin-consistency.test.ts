import { describe, expect, it } from 'vitest'
import { BUILTIN_MANIFESTS } from '@shared/builtin-manifests'
import { BUILTIN_MCP_PLUGINS, builtinDeclaredToolNames } from './builtin/registry'
import { builtinMcpConsistency, builtinMcpHandler } from './builtin/handlers'
import { BUILTIN_MCP_TOOL_META } from '@shared/mcp/builtin-tools'

/**
 * 内置插件的 MCP 声明有两处来源：
 * - 各插件 manifest 里的 `mcp` 字段（渲染层，插件详情页与宿主注册表读它）；
 * - `src/mcp/builtin/registry.ts` 的静态表（纯 Node CLI 读它）。
 * 这里断言两者完全一致，防止一边加了另一边没加。
 */
describe('内置插件 MCP 声明一致性', () => {
  const declared = builtinDeclaredToolNames()

  it('manifest 声明支持 MCP 的插件都在静态注册表里，且工具名一致', () => {
    const fromManifest = BUILTIN_MANIFESTS.filter((m) => m.mcp?.enabled === true)
    expect(fromManifest.length).toBeGreaterThan(0)

    for (const manifest of fromManifest) {
      const entry = BUILTIN_MCP_PLUGINS.find((p) => p.pluginId === manifest.id)
      expect(entry, `静态注册表缺少 ${manifest.id}`).toBeTruthy()
      const manifestTools = (manifest.mcp?.tools ?? []).map((t) => t.name).sort()
      const staticTools = [...(declared[manifest.id] ?? [])].sort()
      expect(staticTools, `${manifest.id} 的工具清单不一致`).toEqual(manifestTools)
    }
  })

  it('静态注册表里的插件 manifest 也都声明了 MCP', () => {
    for (const plugin of BUILTIN_MCP_PLUGINS) {
      const manifest = BUILTIN_MANIFESTS.find((m) => m.id === plugin.pluginId)
      expect(manifest, `找不到 ${plugin.pluginId} 的 manifest`).toBeTruthy()
      expect(manifest?.mcp?.enabled, `${plugin.pluginId} 的 manifest 未声明 mcp.enabled`).toBe(true)
    }
  })

  it('工具元数据与实现一一对应', () => {
    const { missing, extra } = builtinMcpConsistency()
    expect(missing).toEqual([])
    expect(extra).toEqual([])
    for (const name of Object.keys(BUILTIN_MCP_TOOL_META)) {
      expect(typeof builtinMcpHandler(name), `${name} 缺少实现`).toBe('function')
    }
  })

  it('工具名符合 MCP 命名规范', () => {
    for (const name of Object.keys(BUILTIN_MCP_TOOL_META)) {
      expect(name).toMatch(/^[a-z][a-z0-9_-]{1,63}$/)
    }
  })
})
