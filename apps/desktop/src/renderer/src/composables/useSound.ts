import notifyUrl from '@/assets/sounds/notify.wav?url'
import { useSettingsStore } from '@/stores/settings'

let audio: HTMLAudioElement | null = null

/** 播放一次提示音；试听按钮传 force:true（恒播放，不受开关限制） */
export function playNotifySound(opts: { force?: boolean } = {}): void {
  if (!opts.force) {
    try {
      if (!useSettingsStore().settings?.soundEnabled) return
    } catch {
      return
    }
  }
  if (!audio) {
    audio = new Audio(notifyUrl)
    audio.preload = 'auto'
  }
  try {
    audio.currentTime = 0
    void audio.play().catch(() => {
      // 播放失败不打扰用户
    })
  } catch {
    // 忽略
  }
}

/** 订阅 main 发出的 qizuo:sound:play 事件（App.vue 调用一次） */
export function useSound(): void {
  window.qizuo?.on.soundPlay(() => playNotifySound())
}
