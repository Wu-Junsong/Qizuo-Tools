import type { AppNotice } from '@qizuo/plugin-sdk'
import type { SettingsStore } from './settings-store'

export class NoticeService {
  constructor(private readonly settings: SettingsStore) {}

  /** 写入一条待展示的一次性提示（同一 kind + version/backupFile 不重复写） */
  pushPending(input: Omit<AppNotice, 'id' | 'createdAt'>): AppNotice {
    const now = Date.now()
    const notice: AppNotice = {
      ...input,
      id: `${input.kind}-${now}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: now
    }
    const current = this.settings.get().pendingNotices
    const duplicate = current.some(
      (n) => n.kind === notice.kind && n.version === notice.version && n.backupFile === notice.backupFile
    )
    if (!duplicate) {
      this.settings.patchInternal({ pendingNotices: [...current, notice] })
    }
    return notice
  }

  /** 已读回执：按 id 移除；不存在时幂等返回 true */
  consume(id: string): true {
    const current = this.settings.get().pendingNotices
    const next = current.filter((n) => n.id !== id)
    if (next.length !== current.length) {
      this.settings.patchInternal({ pendingNotices: next })
    }
    return true
  }

  list(): AppNotice[] {
    return [...this.settings.get().pendingNotices].sort((a, b) => a.createdAt - b.createdAt)
  }

  /**
   * 启动升级判定：lastRunVersion 非空且与当前版本不同 → 生成 upgraded 提示；
   * 首次安装（lastRunVersion === null）只记录版本、不提示。
   */
  checkUpgrade(currentVersion: string): AppNotice | null {
    const last = this.settings.get().lastRunVersion
    let notice: AppNotice | null = null
    if (last !== null && last !== currentVersion) {
      notice = this.pushPending({ kind: 'upgraded', version: currentVersion })
    }
    if (last !== currentVersion) {
      this.settings.patchInternal({ lastRunVersion: currentVersion })
    }
    return notice
  }

  /** 数据库损坏恢复后写入一次性提示，并记录损坏备份文件名 */
  recordDbRecovered(backupFile: string): AppNotice {
    return this.pushPending({ kind: 'db-recovered', backupFile })
  }
}
