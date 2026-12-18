import type { BuiltinToolModule, LocalPluginModule } from '@qizuo/plugin-sdk'
import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  type Component
} from 'vue'
import { createToolContext, TOOL_CONTEXT_KEY } from './useCapability'

export const MAX_ALIVE_TOOLS = 6

export type ToolLoader =
  | { kind: 'builtin'; load: () => Promise<BuiltinToolModule<Component>> }
  | { kind: 'local'; load: () => Promise<LocalPluginModule> }

export interface RunnerEntry {
  pluginId: string
  epoch: number
  name: string
  component: Component
}

/** 有序白名单 LRU：去重 → 追加到末尾 → 超出上限裁掉最旧（纯函数，可单测） */
export function pushLru(names: string[], name: string, max: number): string[] {
  const next = names.filter((n) => n !== name)
  next.push(name)
  while (next.length > max) next.shift()
  return next
}

/** 从 aliveNames 中移除某插件的所有缓存条目（纯函数） */
export function removePluginEntries(
  names: string[],
  pluginId: string
): { next: string[]; removed: string[] } {
  const prefix = `tool:${pluginId}@`
  const removed = names.filter((n) => n.startsWith(prefix))
  return { next: names.filter((n) => !n.startsWith(prefix)), removed }
}

export function entryName(pluginId: string, epoch: number): string {
  return `tool:${pluginId}@${epoch}`
}

export interface CreateEntryOptions {
  pluginId: string
  epoch: number
  loader: ToolLoader
  onError(err: unknown): void
  onUnmounted?(): void
}

/**
 * 唯一 name 的运行时包装组件：
 * - 内置：provide(ToolContext) + 渲染工具 SFC（懒加载）
 * - 本地：容器 div，onMounted 后 mount(el, ctx)，onBeforeUnmount 调 unmount()
 * KeepAlive 的 include 按组件 name 匹配，因此 name 必须唯一（tool:<id>@<epoch>）。
 */
export function createEntry(opts: CreateEntryOptions): RunnerEntry {
  const name = entryName(opts.pluginId, opts.epoch)
  const loader = opts.loader
  const component = defineComponent({
    name,
    setup() {
      if (loader.kind === 'builtin') {
        const ctx = createToolContext(opts.pluginId)
        provide(TOOL_CONTEXT_KEY, ctx)
        const mod = shallowRef<Component | null>(null)
        onMounted(async () => {
          try {
            const loaded = await loader.load()
            mod.value = loaded.component
          } catch (err) {
            opts.onError(err)
          }
        })
        onBeforeUnmount(() => {
          opts.onUnmounted?.()
        })
        return () => (mod.value ? h(mod.value) : h('div', { class: 'qz-tool-loading' }, '正在加载…'))
      }

      const el = ref<HTMLElement | null>(null)
      let api: LocalPluginModule | null = null
      onMounted(async () => {
        try {
          api = await loader.load()
          if (!el.value) return
          await api.mount(el.value, createToolContext(opts.pluginId))
        } catch (err) {
          opts.onError(err)
        }
      })
      onBeforeUnmount(() => {
        try {
          api?.unmount?.()
        } catch (err) {
          console.warn('[qizuo] plugin unmount failed', err)
        }
        if (el.value) el.value.innerHTML = ''
        opts.onUnmounted?.()
      })
      return () => h('div', { ref: el, class: 'qz-plugin-root' })
    }
  })
  return { pluginId: opts.pluginId, epoch: opts.epoch, name, component }
}
