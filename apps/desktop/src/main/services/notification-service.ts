import type { Logger } from '../shared/logger'
import type { SettingsStore } from './settings-store'

export interface NotifyOptions {
  title: string
  body?: string
  silent?: boolean
}

export interface NotificationHandle {
  on(event: 'click' | 'close', listener: () => void): void
  show(): void
}

export type NotificationFactory = (options: {
  title: string
  body?: string
  silent: boolean
}) => NotificationHandle

export interface NotificationServiceDeps {
  settings: SettingsStore
  logger: Logger
  factory: NotificationFactory
  onSound: () => void
  onFocus: () => void
}

/**
 * 通知与提示音规则表（docs/02 §6.7）：
 * - silent:true → 不弹不响，调用仍成功
 * - 通知「出不出」只看 notificationsEnabled；提示音「响不响」只看 soundEnabled（互不影响）
 * - 系统通知自身 silent:true，声音统一由应用播，避免双响
 */
export class NotificationService {
  private readonly live = new Set<NotificationHandle>()

  constructor(private readonly deps: NotificationServiceDeps) {}

  notify(input: NotifyOptions): void {
    const { settings, logger } = this.deps
    if (input.silent === true) {
      logger.info('notify-silent', input.title)
      return
    }
    const s = settings.get()
    if (s.notificationsEnabled) {
      try {
        const handle = this.deps.factory({
          title: input.title,
          ...(input.body !== undefined ? { body: input.body } : {}),
          silent: true
        })
        this.live.add(handle)
        const release = (): void => {
          this.live.delete(handle)
        }
        handle.on('click', () => {
          release()
          this.deps.onFocus()
        })
        handle.on('close', release)
        handle.show()
      } catch (err) {
        logger.warn('notify-os-denied', err)
      }
    } else {
      logger.info('notify-suppressed', input.title)
    }
    // 提示音独立于通知开关
    if (s.soundEnabled) {
      this.deps.onSound()
    }
  }

  /** 当前持有的通知句柄数量（验证点击前不被 GC 回收） */
  liveCount(): number {
    return this.live.size
  }

  clear(): void {
    this.live.clear()
  }
}
