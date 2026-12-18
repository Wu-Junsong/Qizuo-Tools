import { msg, MSG, type AppNotice } from '@qizuo/plugin-sdk'
import { useSettingsStore } from '@/stores/settings'
import { useToastStore } from '@/stores/toast'
import { appApi, settingsApi } from '@/services/api'

function noticeText(notice: AppNotice): string {
  if (notice.kind === 'db-recovered') return MSG.DB_CORRUPT_NOTICE
  return msg('UPGRADED_NOTICE', { version: notice.version ?? '' })
}

/** 一次性提示：拉取 → 逐条 Toast → 立即 consumeNotice 回执（重启不再出现） */
export async function flushNotices(): Promise<void> {
  const appInfo = await appApi.info()
  const notices = appInfo.notices
  if (notices.length === 0) return
  const toast = useToastStore()
  for (const notice of notices) {
    toast.info(noticeText(notice))
    await appApi.consumeNotice(notice.id)
  }
  try {
    const settingsStore = useSettingsStore()
    settingsStore.apply(await settingsApi.get())
  } catch {
    // 提示已展示，刷新失败不影响
  }
}
