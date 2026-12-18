import type { AppInfo } from '@qizuo/plugin-sdk'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { appApi } from '@/services/api'
import { setPlatform } from '@/services/platform'

export const useAppStore = defineStore('app', () => {
  const info = ref<AppInfo | null>(null)

  async function init(): Promise<void> {
    info.value = await appApi.info()
    setPlatform(info.value.platform === 'darwin' ? 'darwin' : 'win32')
  }

  function apply(next: AppInfo): void {
    info.value = next
  }

  return { info, init, apply }
})
