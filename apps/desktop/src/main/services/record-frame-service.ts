import { BrowserWindow } from 'electron'
import type { Logger } from '../shared/logger'

/**
 * 区域录制边框服务：录制期间在选区四周显示 2px 红色边框。
 *
 * 实现：一个 transparent 窗体 + CSS 边框（像素级实测本机透明有效；
 * setShape 方案在 125% 缩放屏上坐标错乱会变成实心白块，已弃用）。
 * 窗口比选区外扩 2px，CSS border 恰好落在选区外圈——录制画面里不会出现边框；
 * 中间全透明不遮内容；鼠标穿透不挡操作。
 * 注意：transparent 窗体不能设 backgroundColor（会失效成不透明白底），见 docs/踩坑记录.md。
 */
export class RecordFrameService {
  private frame: BrowserWindow | null = null

  constructor(private readonly deps: { logger: Logger }) {}

  /** 边框窗加载的极简页面：全透明 + 四边 2px 红框 */
  private static frameHtml(): string {
    const css = 'html,body{background:transparent;margin:0;overflow:hidden}' +
      '.f{position:fixed;inset:0;box-sizing:border-box;border:2px solid #e5484d;pointer-events:none}'
    return (
      'data:text/html;charset=utf-8,' +
      encodeURIComponent(`<style>${css}</style><div class="f"></div>`)
    )
  }

  /**
   * 显示录制边框。
   * @param rect 框选矩形（覆盖层 CSS 像素，相对该显示器原点）
   * @param display 该显示器原点的全局坐标（DIP）
   */
  async show(
    rect: { left: number; top: number; width: number; height: number },
    display: { x: number; y: number }
  ): Promise<void> {
    this.hide()
    const B = 2
    const x = display.x + Math.round(rect.left) - B
    const y = display.y + Math.round(rect.top) - B
    const w = Math.round(rect.width) + 2 * B
    const h = Math.round(rect.height) + 2 * B
    let win: BrowserWindow | null = null
    try {
      win = new BrowserWindow({
        x,
        y,
        width: w,
        height: h,
        frame: false,
        show: false,
        resizable: false,
        movable: false,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        transparent: true
      })
      await win.loadURL(RecordFrameService.frameHtml())
    } catch (err) {
      this.deps.logger.warn('record-frame-create-failed', err)
      if (win && !win.isDestroyed()) win.destroy()
      return
    }
    win.setIgnoreMouseEvents(true)
    win.setAlwaysOnTop(true, 'screen-saver')
    win.showInactive()
    this.frame = win
    // Windows 会把 resizable:false 的无边框窗钳制到工作区，显示后强制回写（边框跟窗走，必须回正）
    this.enforce({ x, y, w, h }, 0)
  }

  /** 隐藏并销毁边框窗口 */
  hide(): void {
    if (this.frame && !this.frame.isDestroyed()) this.frame.destroy()
    this.frame = null
  }

  /** 应用退出收尾 */
  disposeAll(): void {
    this.hide()
  }

  /** 显示后回写边界（容差 2 DIP） */
  private enforce(spec: { x: number; y: number; w: number; h: number }, attempt: number): void {
    setTimeout(() => {
      const win = this.frame
      if (!win || win.isDestroyed()) return
      const b = win.getBounds()
      if (
        Math.abs(b.x - spec.x) > 2 ||
        Math.abs(b.y - spec.y) > 2 ||
        Math.abs(b.width - spec.w) > 2 ||
        Math.abs(b.height - spec.h) > 2
      ) {
        win.setBounds({ x: spec.x, y: spec.y, width: spec.w, height: spec.h })
        if (attempt < 3) this.enforce(spec, attempt + 1)
      }
    }, 120)
  }
}
