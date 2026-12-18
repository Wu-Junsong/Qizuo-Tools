import { defineStore } from 'pinia'
import { nextTick, ref, shallowRef } from 'vue'
import {
  createEntry,
  entryName,
  MAX_ALIVE_TOOLS,
  pushLru,
  removePluginEntries,
  type RunnerEntry
} from '@/composables/useToolRunner'
import { loaderFor } from '@/plugins/registry'
import { usePluginsStore } from '@/stores/plugins'

/**
 * 工具容器状态（跨路由存活）：aliveNames 有序白名单（≤6，LRU）+ current + error。
 * KeepAlive 通过 :include="aliveNames" 缓存工具实例；切换路由后返回仍保留输入。
 */
export const useToolRunnerStore = defineStore('toolRunner', () => {
  const aliveNames = ref<string[]>([])
  const current = shallowRef<RunnerEntry | null>(null)
  const error = ref<string | null>(null)

  const epochs = new Map<string, number>()
  const entries = new Map<string, RunnerEntry>()
  let failureHandler: ((pluginId: string) => void) | null = null

  function setFailureHandler(handler: ((pluginId: string) => void) | null): void {
    failureHandler = handler
  }

  function loaderForPlugin(pluginId: string) {
    const descriptor = usePluginsStore().byId(pluginId)
    return descriptor
      ? loaderFor(pluginId, descriptor.manifest.version, descriptor.updatedAt)
      : null
  }

  function build(pluginId: string, epoch: number, loader: NonNullable<ReturnType<typeof loaderFor>>): RunnerEntry {
    const name = entryName(pluginId, epoch)
    const existing = entries.get(name)
    if (existing) return existing
    const entry = createEntry({
      pluginId,
      epoch,
      loader,
      onError: (err) => {
        error.value = err instanceof Error ? err.message : String(err)
        failureHandler?.(pluginId)
      }
    })
    entries.set(name, entry)
    return entry
  }

  function dropEntries(names: string[]): void {
    for (const name of names) entries.delete(name)
  }

  function open(pluginId: string): boolean {
    error.value = null
    const loader = loaderForPlugin(pluginId)
    if (!loader) {
      error.value = `未找到工具 ${pluginId}`
      current.value = null
      return false
    }
    const alive = aliveNames.value.find((n) => n.startsWith(`tool:${pluginId}@`))
    if (alive) {
      const epoch = Number(alive.split('@')[1] ?? '0')
      current.value = build(pluginId, epoch, loader)
      return true
    }
    const epoch = (epochs.get(pluginId) ?? 0) + 1
    epochs.set(pluginId, epoch)
    const entry = build(pluginId, epoch, loader)
    const before = aliveNames.value
    const next = pushLru(before, entry.name, MAX_ALIVE_TOOLS)
    dropEntries(before.filter((n) => !next.includes(n)))
    aliveNames.value = next
    current.value = entry
    return true
  }

  /** 重试 / 重置此工具：移出 include → nextTick（prune → onBeforeUnmount）→ 新 epoch 新 name */
  async function restart(pluginId: string): Promise<void> {
    error.value = null
    const { next, removed } = removePluginEntries(aliveNames.value, pluginId)
    if (removed.length > 0) {
      aliveNames.value = next
      dropEntries([...removed])
      await nextTick()
    }
    const loader = loaderForPlugin(pluginId)
    if (!loader) {
      error.value = `未找到工具 ${pluginId}`
      if (current.value?.pluginId === pluginId) current.value = null
      return
    }
    const epoch = (epochs.get(pluginId) ?? 0) + 1
    epochs.set(pluginId, epoch)
    const entry = build(pluginId, epoch, loader)
    const before = aliveNames.value
    const after = pushLru(before, entry.name, MAX_ALIVE_TOOLS)
    dropEntries(before.filter((n) => !after.includes(n)))
    aliveNames.value = after
    current.value = entry
  }

  /** 停用 / 删除 / 更新插件时强制驱逐其缓存条目 */
  async function evict(pluginId: string): Promise<void> {
    const { next, removed } = removePluginEntries(aliveNames.value, pluginId)
    epochs.delete(pluginId)
    if (removed.length > 0) {
      aliveNames.value = next
      dropEntries(removed)
      await nextTick()
    }
    if (current.value?.pluginId === pluginId) current.value = null
  }

  return { aliveNames, current, error, setFailureHandler, open, restart, evict }
})
