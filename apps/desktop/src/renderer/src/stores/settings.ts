import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Settings, SettingsPatch, ThemeMode } from '@qizuo/plugin-sdk'
import { settingsApi } from '@/services/api'

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<Settings | null>(null)

  const theme = computed<ThemeMode>(() => settings.value?.theme ?? 'light')

  async function init(): Promise<void> {
    settings.value = await settingsApi.get()
  }

  function apply(next: Settings): void {
    settings.value = next
  }

  async function patch(patch: SettingsPatch): Promise<Settings> {
    const next = await settingsApi.patch(patch)
    settings.value = next
    return next
  }

  async function reset(): Promise<Settings> {
    const next = await settingsApi.reset()
    settings.value = next
    return next
  }

  return { settings, theme, init, apply, patch, reset }
})
