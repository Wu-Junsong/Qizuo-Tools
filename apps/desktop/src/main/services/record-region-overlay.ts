import { desktopCapturer, screen, type Display } from 'electron'
import type { BrowserWindow } from 'electron'
import type { RecordRegionSelection, RecordRegionRect } from '@qizuo/plugin-sdk'
import type { Logger } from '../shared/logger'
import type { WindowManager } from '../app/window-manager'

/** 一次区域选择会话：覆盖窗 wcId → 所选显示器的屏幕源、缩放系数、原点坐标与桌面快照 */
interface RegionSession {
  sourceId: string
  scaleFactor: number
  /** 该显示器原点全局坐标（DIP），供录制边框定位 */
  origin: { x: number; y: number }
  /** 快照 dataURL：覆盖层用它当背景（不依赖窗口透明，选区必然可见） */
  dataUrl: string
}

/**
 * 录制区域选择覆盖窗服务（仿 ScreenshotOverlayService 的决策 Promise 模式）。
 *
 * 流程：光标所在显示器上铺一个透明置顶覆盖窗（暗化 + 拖拽框选）→ 用户确认后
 * 覆盖层经 RECORD_REGION_DONE 回传框选矩形（DIP）→ 本服务补上该显示器的
 * desktopCapturer 屏幕源 id，组成 RecordRegionSelection 交回插件 View；
 * Esc / 关窗一律按「取消」兜底（resolve null）。
 */
export class RecordRegionOverlayService {
  private pendingResolve: ((value: RecordRegionSelection | null) => void) | null = null
  /** 进行中的完整 Promise（含建窗/校正阶段），并发调用复用同一个 */
  private pending: Promise<RecordRegionSelection | null> | null = null
  /** 每块显示器一个选区覆盖窗 */
  private overlays: BrowserWindow[] = []
  private readonly sessions = new Map<number, RegionSession>()
  private callerWindowId: number | undefined

  constructor(
    private readonly deps: {
      windows: WindowManager
      logger: Logger
    }
  ) {}

  /** 发起一次区域选择；进行中时返回同一个 Promise */
  start(callerWindowId?: number): Promise<RecordRegionSelection | null> {
    if (this.pending) return this.pending
    this.callerWindowId = callerWindowId
    this.pending = this.run()
    const promise = this.pending
    void promise.finally(() => {
      if (this.pending === promise) this.pending = null
    })
    return promise
  }

  /** 覆盖层提交结果：矩形为覆盖层 CSS 像素坐标（相对显示器原点）；取消或格式不符按 null 处理 */
  submit(
    webContentsId: number,
    payload: { cancelled: boolean; rect?: RecordRegionRect; clientWidth?: number; clientHeight?: number }
  ): void {
    const session = this.sessions.get(webContentsId)
    const rect = payload.rect
    if (
      payload.cancelled ||
      !session ||
      !rect ||
      !Number.isFinite(rect.left) ||
      !Number.isFinite(rect.top) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height) ||
      rect.width < 1 ||
      rect.height < 1
    ) {
      this.finish(null)
      return
    }
    this.finish({
      sourceId: session.sourceId,
      rect,
      clientWidth: payload.clientWidth ?? 0,
      clientHeight: payload.clientHeight ?? 0,
      scaleFactor: session.scaleFactor,
      displayX: session.origin.x,
      displayY: session.origin.y
    })
  }

  /** 覆盖层取会话内容（桌面快照背景）：经 OVERLAY_GET 调用，无会话返回 null */
  getFor(webContentsId: number): { dataUrl: string } | null {
    const session = this.sessions.get(webContentsId)
    return session ? { dataUrl: session.dataUrl } : null
  }

  /** 应用退出时收尾：关闭覆盖窗并按「取消」解析，避免调用方永久挂起 */
  finishOnQuit(): void {
    this.finish(null)
  }

  private async run(): Promise<RecordRegionSelection | null> {
    return new Promise<RecordRegionSelection | null>((resolve) => {
      this.pendingResolve = resolve
      void this.openOverlay()
    })
  }

  private async openOverlay(): Promise<void> {
    try {
      // 选择期间隐藏本应用窗口：既不挡视线，也避免把工具界面框进录制区域
      this.deps.windows.hideWindowsForCapture()
      // 每块显示器各铺一个选区覆盖窗（各自带快照背景与屏幕源），哪块屏上框选就用哪块的会话
      for (const display of screen.getAllDisplays()) {
        const scale = display.scaleFactor || 1
        const sourceId = await this.findScreenSource(display.id)
        if (!sourceId) continue
        // 抓取该屏快照当覆盖层背景：视觉上等同截图框选（屏幕变灰），
        // 不依赖窗口透明（部分机器上 transparent 窗会失效成纯色底）
        const dataUrl = await this.captureDisplay(display, scale)
        const win = this.deps.windows.createOverlayWindow(
          {
            x: display.bounds.x,
            y: display.bounds.y,
            width: display.bounds.width,
            height: display.bounds.height
          },
          '/overlay/record-region'
        )
        this.overlays.push(win)
        this.sessions.set(win.webContents.id, {
          sourceId,
          scaleFactor: scale,
          origin: { x: display.bounds.x, y: display.bounds.y },
          dataUrl
        })
        this.setupWindow(win, display)
      }
      // 一块可用的屏都没铺上（抓屏/建窗全失败）：按取消兜底
      if (this.overlays.length === 0) {
        this.finish(null)
      }
    } catch (err) {
      this.deps.logger.warn('record-region-open-failed', err)
      this.finish(null)
    }
  }

  /** 显示后校正铺满（Windows 会把 resizable:false 无边框窗钳制到工作区），并挂取消兜底 */
  private setupWindow(win: BrowserWindow, display: Display): void {
    const wcId = win.webContents.id
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return
      // 先全透明再显示，铺满校正完成后一次性显形（躲开 Windows 开窗动画与尺寸跳动）
      win.setOpacity(0)
      win.show()
      win.focus()
      const reveal = (): void => {
        if (!win.isDestroyed()) win.setOpacity(1)
      }
      const safety = setTimeout(reveal, 1500)
      // Windows 坑：显示时会把 resizable:false 的无边框窗口钳制到工作区，
      // 必须在 show 后轮询 setBounds 校正到尺寸稳定（容差 2 DIP），见 docs/踩坑记录.md
      const enforce = (attempt: number): void => {
        if (win.isDestroyed()) {
          clearTimeout(safety)
          return
        }
        win.setBounds({
          x: display.bounds.x,
          y: display.bounds.y,
          width: display.bounds.width,
          height: display.bounds.height
        })
        setTimeout(() => {
          if (win.isDestroyed()) {
            clearTimeout(safety)
            return
          }
          const b = win.getBounds()
          if (
            Math.abs(b.width - display.bounds.width) > 2 ||
            Math.abs(b.height - display.bounds.height) > 2
          ) {
            enforce(attempt + 1)
          } else {
            clearTimeout(safety)
            this.deps.logger.info('record-region-bounds-fixed', { attempt, win: b })
            reveal()
          }
        }, 150)
      }
      enforce(0)
    })
    // Alt+F4 / 系统强制关闭：等同取消。
    // closed 事件在 destroy() 后异步触发，不能碰 win.webContents，必须用创建时捕获的 wcId
    win.once('closed', () => {
      this.sessions.delete(wcId)
      this.finish(null)
    })
  }

  /** 找到指定显示器的 desktopCapturer 屏幕源 id（找不到返回 null） */
  private async findScreenSource(displayId: number): Promise<string | null> {
    const sources = await desktopCapturer.getSources({ types: ['screen'] })
    const matched = sources.find((s) => s.display_id === String(displayId))
    return matched?.id ?? sources[0]?.id ?? null
  }

  /** 抓取指定显示器快照（物理像素分辨率，上限 3840 宽防内存爆炸），失败返回空串 */
  private async captureDisplay(display: Display, scale: number): Promise<string> {
    try {
      const width = Math.min(Math.round(display.bounds.width * scale), 3840)
      const height = Math.round((width / display.bounds.width) * display.bounds.height)
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width, height }
      })
      const shot = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
      return shot?.thumbnail.toDataURL() ?? ''
    } catch (err) {
      this.deps.logger.warn('record-region-capture-failed', err)
      return ''
    }
  }

  /** 结束会话：先解析结果（调用方绝不挂起），再关闭全部覆盖窗并恢复原窗口 */
  private finish(value: RecordRegionSelection | null): void {
    const resolve = this.pendingResolve
    this.pendingResolve = null
    if (resolve) resolve(value)
    try {
      const wins = this.overlays
      this.overlays = []
      this.sessions.clear()
      for (const win of wins) {
        if (!win.isDestroyed()) win.destroy()
      }
    } catch (err) {
      this.deps.logger.warn('record-region-close-failed', err)
    }
    try {
      this.deps.windows.restoreWindowsAfterCapture(this.callerWindowId)
    } catch (err) {
      this.deps.logger.warn('record-region-restore-failed', err)
    }
  }
}
