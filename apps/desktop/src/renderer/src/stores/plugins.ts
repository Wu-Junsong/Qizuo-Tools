import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { PluginDescriptor } from '@qizuo/plugin-sdk'
import { pluginsApi } from '@/services/api'

export const usePluginsStore = defineStore('plugins', () => {
  const list = ref<PluginDescriptor[]>([])
  const loaded = ref(false)
  /** 插件列表版本号：任何影响「哪些插件可用」的变化都会自增，供其它面板判断是否需要重新拉数据 */
  const revision = ref(0)

  const enabled = computed(() =>
    list.value.filter((p) => p.enabled && p.platformSupported)
  )
  const builtin = computed(() => list.value.filter((p) => p.kind === 'builtin'))
  const local = computed(() => list.value.filter((p) => p.kind === 'local'))
  const disabled = computed(() => list.value.filter((p) => !p.enabled))

  function byId(id: string): PluginDescriptor | null {
    return list.value.find((p) => p.manifest.id === id) ?? null
  }

  async function init(): Promise<void> {
    list.value = await pluginsApi.list()
    loaded.value = true
    revision.value += 1
  }

  function apply(next: PluginDescriptor[]): void {
    list.value = next
    revision.value += 1
  }

  async function refresh(): Promise<void> {
    list.value = await pluginsApi.list()
    revision.value += 1
  }

  async function setEnabled(id: string, value: boolean): Promise<void> {
    const updated = await pluginsApi.setEnabled(id, value)
    const index = list.value.findIndex((p) => p.manifest.id === id)
    if (index >= 0) {
      const next = [...list.value]
      next[index] = updated
      list.value = next
    }
    revision.value += 1
  }

  async function setTrusted(id: string, value: boolean): Promise<void> {
    await pluginsApi.setTrusted(id, value)
    await refresh()
  }

  return {
    list,
    loaded,
    revision,
    enabled,
    builtin,
    local,
    disabled,
    byId,
    init,
    apply,
    refresh,
    setEnabled,
    setTrusted
  }
})
