import { screen, type BrowserWindow } from 'electron'
import type { CalendarReminderPayload } from '@qizuo/plugin-sdk'
import type { WindowManager } from '../app/window-manager'

/** 胶囊（收起态）尺寸（DIP）：左/右缘为竖向胶囊，上缘为横向胶囊 */
const PILL_W = 56
const PILL_H = 230
const PILL_TOP_W = 230
const PILL_TOP_H = 56
/** 面板（展开态）尺寸（DIP）：给 CalendarBoard 完整态（7 列月历 + 底部编辑栏）足够宽度 */
const PANEL_W = 720
const PANEL_H = 640

/** 胶囊收起/展开两种模式 */
export type CapsuleMode = 'pill' | 'panel'
/** 吸附边：屏幕工作区左缘 / 上缘 / 右缘 */
export type CapsuleEdge = 'left' | 'top' | 'right'

/** 模式切换 / 拖动后回传给渲染层的落位信息 */
export interface CapsulePlacement {
  mode: CapsuleMode
  edge: CapsuleEdge
}

/** 按模式与吸附边取窗口尺寸（上缘胶囊是横向的，尺寸与左右缘竖向胶囊互换） */
function sizeFor(mode: CapsuleMode, edge: CapsuleEdge): { w: number; h: number } {
  if (mode === 'panel') return { w: PANEL_W, h: PANEL_H }
  return edge === 'top' ? { w: PILL_TOP_W, h: PILL_TOP_H } : { w: PILL_W, h: PILL_H }
}

/**
 * 吸附胶囊日历服务（桌面挂件方案的替代形态）。
 *
 * 桌面挂件（钉在桌面图标层之上、所有普通窗口之下）已被实证否决：Win+D「显示桌面」
 * 会把桌面视图整体抬到所有窗口之上且不改动窗口任何状态位（ico/vis/cloak 全不变，
 * 见 docs/踩坑记录.md），应用侧无任何可靠手段保持可见。
 *
 * 胶囊形态完全避开该问题：窗口是普通 alwaysOnTop 悬浮窗，吸附在屏幕工作区左右缘，
 * 点击弹出完整日历面板，再点收起为胶囊。拖动沿边缘滑动、跨中线自动换边。
 */
export class DesktopCalendarService {
  private win: BrowserWindow | null = null
  private mode: CapsuleMode = 'pill'
  private edge: CapsuleEdge = 'right'
  /**
   * 虚拟未吸附位置：累积鼠标原始位移、不被吸附回拉。
   * 吸附判定与落位都基于它——若用「已吸附的实际位置」做基准，横向位移每帧
   * 都被吸回边缘归零，永远累积不出跨越屏幕中线的位移（换边拖不动的根因）。
   * 换边/模式切换后以实际落位重置。
   */
  private vPos: { x: number; y: number } = { x: 0, y: 0 }
  private vPosValid = false

  constructor(
    private readonly deps: {
      windows: WindowManager
    }
  ) {}

  /** 日历窗口当前是否可见（不存在 / 已销毁按隐藏算） */
  isVisible(): boolean {
    return this.win !== null && !this.win.isDestroyed() && this.win.isVisible()
  }

  /** 当前落位（模式 + 吸附边），渲染层初始化/热重载时按此恢复布局 */
  placement(): CapsulePlacement {
    return { mode: this.mode, edge: this.edge }
  }

  /** 显示/隐藏切换：重复调用幂等（已存在窗口复用），返回切换后的可见状态 */
  toggle(): boolean {
    if (this.isVisible()) {
      this.hide()
      return false
    }
    this.show()
    return true
  }

  /** 隐藏日历窗口（窗口与落位状态保留，重新显示回到原位） */
  hide(): void {
    if (this.win && !this.win.isDestroyed()) this.win.hide()
  }

  /** 应用退出收尾：销毁窗口 */
  disposeOnQuit(): void {
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
    if (this.reminderWin && !this.reminderWin.isDestroyed()) this.reminderWin.destroy()
    this.reminderWin = null
  }

  /**
   * 按位移增量拖动（仅日历窗口自身的 webContents 可调用）：
   * 拖动目标位置中心点到左/上/右三个边缘就近吸附——左/右缘胶囊纵向自由滑动
   * （钳制在工作区内），上缘胶囊横向自由滑动；跨越吸附分界自动换边
   * （竖向胶囊 ↔ 横向胶囊，窗口尺寸随边切换）。返回落位；非日历窗口调用返回 null。
   */
  move(dx: number, dy: number, senderId: number): CapsulePlacement | null {
    const win = this.ownedWindow(senderId)
    if (!win) return null
    const [x = 0, y = 0] = win.getPosition()
    const [w = 0, h = 0] = win.getSize()
    if (!this.vPosValid) {
      this.vPos = { x, y }
      this.vPosValid = true
    }
    // 先按「未钳制目标位置」的中心点就近判断屏幕：中心点一旦越过屏幕分界，
    // 就近屏幕切换到另一块屏（若先按当前屏幕钳制，位置永远出不了这块屏——跨屏拖不动的根因）
    const tx = this.vPos.x + dx
    const ty = this.vPos.y + dy
    const { workArea } = screen.getDisplayNearestPoint({
      x: Math.round(tx + w / 2),
      y: Math.round(ty + h / 2)
    })
    // 虚拟位置累积原始位移（不被吸附回拉），钳制在目标屏幕工作区范围内
    this.vPos.x = Math.min(Math.max(tx, workArea.x), workArea.x + workArea.width - w)
    this.vPos.y = Math.min(Math.max(ty, workArea.y), workArea.y + workArea.height - h)
    // 三边就近吸附：虚拟中心点到左/上/右边缘距离取最小
    const cx = this.vPos.x + w / 2
    const cy = this.vPos.y + h / 2
    const dLeft = cx - workArea.x
    const dRight = workArea.x + workArea.width - cx
    const dTop = cy - workArea.y
    const prevEdge = this.edge
    this.edge = dTop <= dLeft && dTop <= dRight ? 'top' : dLeft <= dRight ? 'left' : 'right'
    const { w: nw, h: nh } = sizeFor(this.mode, this.edge)
    let nx: number
    let ny: number
    if (this.edge === 'top') {
      // 上缘：横向贴顶，横向自由滑动（钳制）
      ny = workArea.y
      nx = Math.min(Math.max(this.vPos.x, workArea.x), workArea.x + workArea.width - nw)
    } else {
      // 左/右缘：横向贴边，纵向自由滑动（钳制）
      ny = Math.min(Math.max(this.vPos.y, workArea.y), workArea.y + workArea.height - nh)
      nx = this.edge === 'right' ? workArea.x + workArea.width - nw : workArea.x
    }
    win.setBounds({ x: nx, y: ny, width: nw, height: nh })
    // 换边（尺寸/朝向变化）后以实际落位重置虚拟位置，作为下一次拖动的基准
    if (prevEdge !== this.edge) {
      this.vPos = { x: nx, y: ny }
    }
    return { mode: this.mode, edge: this.edge }
  }

  /**
   * 切换胶囊/面板模式（仅日历窗口自身的 webContents 可调用）：
   * 改窗口尺寸，吸附边不变，沿边方向以当前窗口中心为锚重新钳制。
   * 返回落位；调用方不是日历窗口时返回 null。
   */
  setMode(mode: CapsuleMode, senderId: number): CapsulePlacement | null {
    const win = this.ownedWindow(senderId)
    if (!win) return null
    this.mode = mode
    const [w = 0, h = 0] = win.getSize()
    const [x = 0, y = 0] = win.getPosition()
    const { workArea } = screen.getDisplayNearestPoint({ x: Math.round(x + w / 2), y: Math.round(y + h / 2) })
    const { w: nw, h: nh } = sizeFor(mode, this.edge)
    let nx: number
    let ny: number
    if (this.edge === 'top') {
      // 上缘：纵向贴顶，横向以当前中心为锚钳制
      ny = workArea.y
      nx = Math.min(Math.max(Math.round(x + w / 2 - nw / 2), workArea.x), workArea.x + workArea.width - nw)
    } else {
      // 左/右缘：横向贴边，纵向以当前中心为锚钳制
      ny = Math.min(Math.max(Math.round(y + h / 2 - nh / 2), workArea.y), workArea.y + workArea.height - nh)
      nx = this.edge === 'right' ? workArea.x + workArea.width - nw : workArea.x
    }
    win.setBounds({ x: nx, y: ny, width: nw, height: nh })
    // 模式切换后以实际落位重置虚拟位置
    this.vPos = { x: nx, y: ny }
    this.vPosValid = true
    return { mode: this.mode, edge: this.edge }
  }

  /** 校验调用方确实是日历窗口自身（窗口只能移动/切换自己） */
  private ownedWindow(senderId: number): BrowserWindow | null {
    if (!this.win || this.win.isDestroyed()) return null
    if (this.win.webContents.id !== senderId) return null
    return this.win
  }

  private show(): void {
    // 已有窗口（隐藏态）：重新显示即可，落位不变
    if (this.win && !this.win.isDestroyed()) {
      this.win.show()
      return
    }
    // 首次显示：主屏工作区右缘垂直居中
    const workArea = screen.getPrimaryDisplay().workArea
    const bx = workArea.x + workArea.width - PILL_W
    const by = workArea.y + Math.round((workArea.height - PILL_H) / 2)
    const win = this.deps.windows.createCapsuleWindow(
      { x: bx, y: by, width: PILL_W, height: PILL_H },
      '/overlay/desktop-calendar'
    )
    this.win = win
    this.vPos = { x: bx, y: by }
    this.vPosValid = true
    // closed 在 destroy() 后异步触发，此刻窗口所有属性都会抛
    // "Object has been destroyed"——只能做引用比对，不能访问窗口成员
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null
        this.mode = 'pill'
        this.edge = 'right'
        this.vPosValid = false
      }
    })
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) win.show()
    })
  }

  /* --------------------------- 日程到点桌面提醒弹窗 --------------------------- */

  private reminderWin: BrowserWindow | null = null
  private reminderPayload: CalendarReminderPayload | null = null

  /**
   * 弹出桌面级提醒窗（独立置顶小窗口，屏幕右下角）。
   * 已在显示时只更新缓存的载荷并重载页面（页面挂载后经 GET 拉取），不重复开窗。
   */
  showReminder(payload: CalendarReminderPayload): boolean {
    this.reminderPayload = payload
    if (this.reminderWin && !this.reminderWin.isDestroyed()) {
      this.reminderWin.webContents.reload()
      return true
    }
    const w = 420
    const h = 280
    // 弹在用户当前所在屏幕的工作区右下角（不抢全屏焦点，alwaysOnTop 保证可见）
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const win = this.deps.windows.createOverlayWindow(
      {
        x: workArea.x + workArea.width - w - 16,
        y: workArea.y + workArea.height - h - 16,
        width: w,
        height: h
      },
      '/overlay/calendar-reminder'
    )
    this.reminderWin = win
    win.on('closed', () => {
      if (this.reminderWin === win) this.reminderWin = null
    })
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) win.show()
    })
    return true
  }

  /** 提醒弹窗窗口自身拉取当前载荷（主进程缓存最近一次 SHOW 的内容） */
  getReminder(): CalendarReminderPayload | null {
    return this.reminderPayload
  }

  /** 关闭提醒弹窗（仅弹窗窗口自身可关，按 sender webContents id 校验） */
  closeReminder(senderId: number): boolean {
    const win = this.reminderWin
    if (!win || win.isDestroyed() || win.webContents.id !== senderId) return false
    this.reminderPayload = null
    this.reminderWin = null
    win.destroy()
    return true
  }
}
