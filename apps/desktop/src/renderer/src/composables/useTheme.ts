import { onScopeDispose, ref, watchEffect } from 'vue'
import { useSettingsStore } from '@/stores/settings'

/** 当前解析后的主题是否为深色（驱动 QzUiProvider 的 Naive UI 明暗主题与离散反馈 API） */
export const isUiDark = ref(false)

/**
 * 主题 localStorage 键：主窗口把解析后的主题落盘，overlay 窗口（吸附胶囊等跳过
 * settingsStore.init() 的窗口）从这里取主题，并靠 storage 事件实时跟随主窗口切换。
 */
const THEME_STORAGE_KEY = 'qizuo:ui-theme'

/** 最近一次落盘的主题（同值不重复写，避免多窗口间乒乓） */
let lastPersisted = ''

/** 主题解析：settings.theme → html[data-theme]（跟随系统时监听 prefers-color-scheme） */
export function useTheme(): void {
  const settingsStore = useSettingsStore()
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const systemDark = ref(media.matches)
  const onChange = (event: MediaQueryListEvent): void => {
    systemDark.value = event.matches
  }
  media.addEventListener('change', onChange)

  // overlay 窗口不加载 settingsStore，主题值来自 localStorage；
  // storage 事件只在「另一个」窗口触发，主窗口切换主题时这里实时收到
  const storedTheme = ref(window.localStorage.getItem(THEME_STORAGE_KEY) ?? undefined)
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return
    storedTheme.value = window.localStorage.getItem(THEME_STORAGE_KEY) ?? undefined
  }
  window.addEventListener('storage', onStorage)

  const stop = watchEffect(() => {
    // 解析顺序：本窗口 settingsStore（主/独立工具窗口）→ localStorage（overlay 窗口）→ light
    const mode = settingsStore.settings?.theme ?? storedTheme.value ?? 'light'
    const resolved = mode === 'system' ? (systemDark.value ? 'dark' : 'light') : mode === 'dark' ? 'dark' : 'light'
    document.documentElement.dataset.theme = resolved
    isUiDark.value = resolved === 'dark'
    // settingsStore 已初始化的窗口负责落盘广播（overlay 窗口 settings 为空只读不写）
    if (settingsStore.settings?.theme && resolved !== lastPersisted) {
      lastPersisted = resolved
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, resolved)
      } catch {
        // 存储不可用时静默：本窗口主题仍生效
      }
    }
  })

  onScopeDispose(() => {
    media.removeEventListener('change', onChange)
    window.removeEventListener('storage', onStorage)
    stop()
  })
}
