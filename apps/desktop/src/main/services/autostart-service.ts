import { app } from 'electron'
import type { Logger } from '../shared/logger'

/**
 * 开机自启：写入/移除 OS 登录项。
 * - Windows：登录项带 `--hidden`（静默启动）
 * - macOS：setLoginItemSettings({ openAtLogin })（macOS 13+ 走 SMAppService）
 */
export class AutostartService {
  constructor(private readonly logger: Logger) {}

  sync(enabled: boolean): boolean {
    try {
      if (!app.isPackaged) {
        // 开发环境不写真实登录项，避免把 electron.exe 注册进 Run 键
        this.logger.info('autostart-dev-simulated', `enabled=${enabled}`)
        return true
      }
      if (process.platform === 'win32') {
        app.setLoginItemSettings({
          openAtLogin: enabled,
          path: process.execPath,
          args: ['--hidden']
        })
      } else if (process.platform === 'darwin') {
        app.setLoginItemSettings({ openAtLogin: enabled })
      }
      this.logger.info('autostart-sync', `enabled=${enabled}`)
      return true
    } catch (err) {
      this.logger.warn('autostart-sync-failed', err)
      return false
    }
  }
}

/** 静默启动判定（全项目唯一一处）：`--hidden` 参数或 macOS 登录项启动 */
export function isSilentStart(argv: string[] = process.argv): boolean {
  if (argv.includes('--hidden')) return true
  if (process.platform === 'darwin') {
    try {
      const info = app.getLoginItemSettings()
      return info.wasOpenedAtLogin === true
    } catch {
      return false
    }
  }
  return false
}
