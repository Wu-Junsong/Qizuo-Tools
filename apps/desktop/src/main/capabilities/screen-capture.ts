import { desktopCapturer, screen } from 'electron'
import { AppError } from '@qizuo/plugin-sdk'
import type { ScreenSnapshot } from '@qizuo/plugin-sdk'
import type { Logger } from '../shared/logger'

/** 逐屏抓取全部显示器：每屏按自身原生分辨率截图，返回各屏在虚拟桌面中的位置（并行抓取） */
export async function captureAllDisplays(logger: Logger): Promise<ScreenSnapshot> {
  try {
    const displays = screen.getAllDisplays()
    if (displays.length === 0) throw new AppError('INTERNAL_ERROR', '未找到可截取的屏幕')
    // 各屏相互独立，并行抓取（串行时多屏用户要多等一倍时间）
    const captures = await Promise.all(
      displays.map(async (display): Promise<ScreenSnapshot['captures'][number]> => {
        const scale = display.scaleFactor || 1
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: {
            width: Math.max(1, Math.round(display.size.width * scale)),
            height: Math.max(1, Math.round(display.size.height * scale))
          }
        })
        const matched = sources.find((s) => s.display_id === String(display.id))
        const source = matched ?? sources[0]
        if (!source?.thumbnail || source.thumbnail.isEmpty()) {
          throw new AppError(
            'PERMISSION_DENIED',
            '系统未授予录屏权限，无法截取屏幕（macOS 请在「系统设置 → 隐私与安全性 → 屏幕录制」中允许本应用）'
          )
        }
        return {
          dataUrl: source.thumbnail.toDataURL(),
          x: display.bounds.x,
          y: display.bounds.y,
          width: display.bounds.width,
          height: display.bounds.height,
          scaleFactor: scale
        }
      })
    )
    return { captures }
  } catch (err) {
    if (err instanceof AppError) throw err
    logger.warn('screen-snapshot-failed', err)
    throw new AppError('INTERNAL_ERROR', '截取屏幕失败')
  }
}
