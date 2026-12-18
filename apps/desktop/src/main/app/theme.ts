import { nativeTheme } from 'electron'
import type { SettingsStore } from '../services/settings-store'

/** 把设置里的主题同步到 nativeTheme（影响原生标题栏、系统对话框与 prefers-color-scheme） */
export function bindNativeTheme(settings: SettingsStore): void {
  const apply = (theme: string): void => {
    nativeTheme.themeSource = theme === 'dark' ? 'dark' : theme === 'system' ? 'system' : 'light'
  }
  apply(settings.get().theme)
  settings.onChange((s) => apply(s.theme))
}
