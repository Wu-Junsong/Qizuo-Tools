import { resolveToolOpenMode } from '@qizuo/plugin-sdk'
import { useRouter } from 'vue-router'
import { windowApi } from '@/services/api'
import { useSettingsStore } from '@/stores/settings'

/**
 * 打开工具的统一入口：
 * 按「该工具的单独设置 → 默认打开方式」决定：独立窗口 → 调 main 创建/聚焦工具窗口；当前工作区 → 路由跳转。
 */
export function useOpenTool(): (pluginId: string) => Promise<void> {
  const router = useRouter()
  const settingsStore = useSettingsStore()
  return async (pluginId: string): Promise<void> => {
    const s = settingsStore.settings
    const mode = s ? resolveToolOpenMode(s, pluginId) : 'window'
    if (mode === 'window') {
      try {
        await windowApi.openTool(pluginId, 'window')
      } catch {
        // api 已统一 Toast
      }
      return
    }
    await router.push(`/tools/${pluginId}`)
  }
}
