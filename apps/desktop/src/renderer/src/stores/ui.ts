import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useUiStore = defineStore('ui', () => {
  const searchOpen = ref(false)
  const detailPluginId = ref<string | null>(null)
  const standalone = ref(false)

  function openSearch(): void {
    searchOpen.value = true
  }

  function closeSearch(): void {
    searchOpen.value = false
  }

  function openDetail(pluginId: string): void {
    detailPluginId.value = pluginId
  }

  function closeDetail(): void {
    detailPluginId.value = null
  }

  return { searchOpen, detailPluginId, standalone, openSearch, closeSearch, openDetail, closeDetail }
})
