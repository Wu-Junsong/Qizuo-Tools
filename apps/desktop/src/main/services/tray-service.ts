import { Menu, Tray, nativeImage } from 'electron'
import type { Logger } from '../shared/logger'

export interface TrayCallbacks {
  open(): void
  toggle(): void
  search(): void
  settings(): void
  quit(): void
}

export interface TrayServiceDeps {
  iconPath: string
  isMac: boolean
  callbacks: TrayCallbacks
  logger: Logger
}

/** 系统托盘（Windows 通知区域 / macOS 菜单栏）与四项菜单。 */
export class TrayService {
  private tray: Tray | null = null

  constructor(private readonly deps: TrayServiceDeps) {}

  create(): void {
    if (this.tray) return
    let image = nativeImage.createFromPath(this.deps.iconPath)
    if (image.isEmpty()) {
      this.deps.logger.warn('tray-icon-missing', this.deps.iconPath)
      image = nativeImage.createEmpty()
    }
    if (this.deps.isMac) image.setTemplateImage(true)
    const tray = new Tray(image)
    tray.setToolTip('Qizuo 工具箱')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开 Qizuo 工具箱', click: () => this.deps.callbacks.open() },
        { label: '搜索工具', click: () => this.deps.callbacks.search() },
        { label: '设置', click: () => this.deps.callbacks.settings() },
        { type: 'separator' },
        { label: '退出', click: () => this.deps.callbacks.quit() }
      ])
    )
    if (!this.deps.isMac) {
      tray.on('click', () => this.deps.callbacks.toggle())
    }
    this.tray = tray
  }

  destroy(): void {
    if (!this.tray) return
    try {
      this.tray.destroy()
    } catch {
      // 忽略销毁异常
    }
    this.tray = null
  }
}
