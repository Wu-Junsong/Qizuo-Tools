import type { BrowserWindow } from 'electron'
import type { Logger } from '../shared/logger'
import type { WindowManager } from '../app/window-manager'
import { captureAllDisplays } from '../capabilities/screen-capture'

/** 覆盖层模式：截图框选（返回所选区域 dataURL）/ 放大镜取色（返回 HEX） */
export type OverlayMode = 'screenshot' | 'pick'

/**
 * 微信式交互截图 / 取色服务。
 *
 * 流程：隐藏本应用全部窗口 → 逐屏抓取当前画面 → 在每块显示器上铺一个全屏置顶
 * 覆盖窗口（背景就是刚抓的画面，视觉上等于「屏幕直接变灰」）→ 用户在覆盖层上完成
 * 框选确认或放大镜单击取色（ipc: OVERLAY_GET / OVERLAY_DONE）→ 关闭全部覆盖层，
 * 把结果（截图 dataURL 或 HEX，取消为 null）交回调用方。
 */
export class ScreenshotOverlayService {
  private pendingResolve: ((value: string | null) => void) | null = null
  /** 进行中的完整 Promise（含隐藏/抓屏阶段），并发调用直接复用 */
  private pending: Promise<string | null> | null = null
  private readonly overlays: BrowserWindow[] = []
  private readonly dataByWcId = new Map<number, { dataUrl: string; mode: OverlayMode }>()

  constructor(
    private readonly deps: {
      windows: WindowManager
      logger: Logger
    }
  ) {}

  /** 发起一次交互截图 / 取色；进行中时返回同一个 Promise */
  start(mode: OverlayMode, callerWindowId?: number): Promise<string | null> {
    if (this.pending) return this.pending
    this.pending = this.run(mode, callerWindowId)
    const promise = this.pending
    void promise.finally(() => {
      if (this.pending === promise) this.pending = null
    })
    return promise
  }

  /** 覆盖层渲染进程取本屏画面与模式；窗口不在会话中（竞态）时返回 null */
  getFor(webContentsId: number): { dataUrl: string; mode: OverlayMode } | null {
    return this.dataByWcId.get(webContentsId) ?? null
  }

  /** 覆盖层提交结果：截图带 dataURL、取色带 hex；取消时两者皆空；提交后关闭全部覆盖层 */
  submit(
    _webContentsId: number,
    payload: { cancelled: boolean; dataUrl?: string; hex?: string }
  ): void {
    const value = payload.cancelled ? null : (payload.hex ?? payload.dataUrl ?? null)
    this.finish(value)
  }

  private async run(mode: OverlayMode, callerWindowId?: number): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      this.pendingResolve = resolve
      void this.openOverlays(mode, callerWindowId)
    })
  }

  private async openOverlays(mode: OverlayMode, callerWindowId?: number): Promise<void> {
    try {
      // 先隐藏本应用窗口（含发起截图的工具页），抓到的画面才是纯桌面
      this.deps.windows.hideWindowsForCapture()
      const snap = await captureAllDisplays(this.deps.logger)
      const route = mode === 'pick' ? '/overlay/color-pick' : '/overlay/screenshot'
      for (const capture of snap.captures) {
        const win = this.deps.windows.createOverlayWindow(
          {
            x: capture.x,
            y: capture.y,
            width: capture.width,
            height: capture.height
          },
          route
        )
        this.dataByWcId.set(win.webContents.id, { dataUrl: capture.dataUrl, mode })
        this.overlays.push(win)
        const setup = (): void => {
          if (!win.isDestroyed()) {
            win.show()
            win.focus()
          }
        }
        win.once('ready-to-show', setup)
        // 用户 Alt+F4 / 系统强制关闭：等同取消。
        // 注意 closed 事件可能在 destroy() 后异步触发，此时 win.webContents 已销毁，
        // 必须用创建时捕获的 id，不能再碰 win.webContents（Object has been destroyed）。
        const wcId = win.webContents.id
        win.once('closed', () => {
          this.dataByWcId.delete(wcId)
          const index = this.overlays.indexOf(win)
          if (index >= 0) this.overlays.splice(index, 1)
          if (this.pendingResolve) {
            const resolve = this.pendingResolve
            this.pendingResolve = null
            this.restore(callerWindowId)
            resolve(null)
          }
        })
      }
    } catch (err) {
      this.deps.logger.warn('screenshot-overlay-open-failed', err)
      this.finish(null, callerWindowId)
    }
  }

  /** 结束会话：先解析结果（保证调用方绝不挂起），再关闭全部覆盖层并恢复原窗口 */
  private finish(value: string | null, callerWindowId?: number): void {
    const resolve = this.pendingResolve
    this.pendingResolve = null
    if (resolve) resolve(value)
    try {
      this.closeAllOverlays()
    } catch (err) {
      this.deps.logger.warn('screenshot-overlay-close-failed', err)
    }
    try {
      this.restore(callerWindowId)
    } catch (err) {
      this.deps.logger.warn('screenshot-overlay-restore-failed', err)
    }
  }

  private closeAllOverlays(): void {
    for (const win of [...this.overlays]) {
      if (!win.isDestroyed()) win.destroy()
    }
    this.overlays.length = 0
    this.dataByWcId.clear()
  }

  private restore(callerWindowId?: number): void {
    this.deps.windows.restoreWindowsAfterCapture(callerWindowId)
  }
}
