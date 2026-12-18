import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { UsageState } from '@qizuo/plugin-sdk'
import { usageApi } from '@/services/api'

export const useUsageStore = defineStore('usage', () => {
  const state = ref<UsageState>({ favorites: [], recent: [] })

  const favorites = computed(() => state.value.favorites)
  const recent = computed(() => state.value.recent)
  const favoriteSet = computed(() => new Set(state.value.favorites))

  async function init(): Promise<void> {
    state.value = await usageApi.get()
  }

  function apply(next: UsageState): void {
    state.value = next
  }

  async function record(pluginId: string): Promise<void> {
    state.value = await usageApi.record(pluginId)
  }

  async function rollback(pluginId: string): Promise<void> {
    state.value = await usageApi.rollback(pluginId)
  }

  async function clearRecent(): Promise<void> {
    state.value = await usageApi.clearRecent()
  }

  async function toggleFavorite(pluginId: string): Promise<void> {
    state.value = await usageApi.toggleFavorite(pluginId)
  }

  return {
    state,
    favorites,
    recent,
    favoriteSet,
    init,
    apply,
    record,
    rollback,
    clearRecent,
    toggleFavorite
  }
})
