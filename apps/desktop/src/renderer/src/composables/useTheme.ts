import { onScopeDispose, ref, watchEffect } from 'vue'
import { useSettingsStore } from '@/stores/settings'

/** 当前解析后的主题是否为深色（驱动 QzUiProvider 的 Naive UI 明暗主题与离散反馈 API） */
export const isUiDark = ref(false)

/** 主题解析：settings.theme → html[data-theme]（跟随系统时监听 prefers-color-scheme） */
export function useTheme(): void {
  const settingsStore = useSettingsStore()
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const systemDark = ref(media.matches)
  const onChange = (event: MediaQueryListEvent): void => {
    systemDark.value = event.matches
  }
  media.addEventListener('change', onChange)

  const stop = watchEffect(() => {
    const mode = settingsStore.settings?.theme ?? 'light'
    const resolved = mode === 'system' ? (systemDark.value ? 'dark' : 'light') : mode
    document.documentElement.dataset.theme = resolved
    isUiDark.value = resolved === 'dark'
  })

  onScopeDispose(() => {
    media.removeEventListener('change', onChange)
    stop()
  })
}
