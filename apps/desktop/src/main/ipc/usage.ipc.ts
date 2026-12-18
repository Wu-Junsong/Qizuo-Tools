import { AppError, CH, type UsageState } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke } from './guard'

function requirePluginId(payload: unknown): string {
  if (typeof payload !== 'string' || payload.length === 0) {
    throw new AppError('INVALID_ARG', '缺少插件 ID')
  }
  return payload
}

/**
 * 收藏/最近使用是全局状态：任何窗口（含独立工具窗口）改动后，
 * 都要把新状态广播给所有窗口，避免「独立窗口点收藏，主窗口收藏列表看不到」。
 */
function broadcast(state: UsageState): UsageState {
  getRuntime().windows.broadcastUsageChanged(state)
  return state
}

export function registerUsageIpc(): void {
  handleInvoke<UsageState>(CH.USAGE_GET, () => getRuntime().usage.state())

  handleInvoke<UsageState>(CH.USAGE_RECORD, (payload) => {
    return broadcast(getRuntime().usage.record(requirePluginId(payload)))
  })

  handleInvoke<UsageState>(CH.USAGE_ROLLBACK, (payload) => {
    return broadcast(getRuntime().usage.rollback(requirePluginId(payload)))
  })

  handleInvoke<UsageState>(CH.USAGE_CLEAR_RECENT, () => {
    return broadcast(getRuntime().usage.clearRecent())
  })

  handleInvoke<UsageState>(CH.USAGE_TOGGLE_FAVORITE, (payload) => {
    return broadcast(getRuntime().usage.toggleFavorite(requirePluginId(payload)))
  })
}
