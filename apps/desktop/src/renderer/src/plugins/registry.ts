import type { BuiltinToolModule, LocalPluginModule } from '@qizuo/plugin-sdk'
import type { Component } from 'vue'
import type { ToolLoader } from '@/composables/useToolRunner'

const builtinModules = import.meta.glob<BuiltinToolModule<Component>>('./builtin/*/index.ts', {
  import: 'default'
})

/**
 * 统一装载器：内置插件走 import.meta.glob 懒加载；其余按本地插件协议 qizuo-plugin:// 动态 import。
 * 新增内置工具只需新建 builtin/<id>/{manifest.ts,index.ts,View.vue}，无需改这里。
 */
export function loaderFor(pluginId: string, version: string, updatedAt?: number): ToolLoader | null {
  const key = `./builtin/${pluginId}/index.ts`
  const importer = builtinModules[key]
  if (importer) {
    return { kind: 'builtin', load: () => importer() }
  }
  return {
    kind: 'local',
    load: async (): Promise<LocalPluginModule> => {
      // ?v=版本号 + &t=更新时间：覆盖更新（即使版本号未变）也能强制刷新 ESM 模块缓存
      const url = `qizuo-plugin://${pluginId}/main.js?v=${encodeURIComponent(version)}${updatedAt ? `&t=${updatedAt}` : ''}`
      try {
        const mod = (await import(/* @vite-ignore */ url)) as LocalPluginModule
        if (typeof mod.mount !== 'function') {
          throw new Error('未导出 mount 函数')
        }
        return mod
      } catch (err) {
        throw new Error(`插件加载失败：${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
}

export function isBuiltinPlugin(pluginId: string): boolean {
  return `./builtin/${pluginId}/index.ts` in builtinModules
}
