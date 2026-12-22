/**
 * 屏幕录制纯函数工具（零依赖，main / renderer 共用，可单测）。
 */

/** Uint8Array → base64（分块转换，避免大分块把 call stack 撑爆） */
export function arrayBufferToBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length)))
  }
  return btoa(binary)
}

/** 毫秒 → 「分:秒」（录制计时展示）；不满 1 分钟显示 0:xx */
export function formatRecordDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** 字节数 → 人类可读大小（B / KB / MB / GB，二进制换算，保留 1 位小数） */
export function formatRecordSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unitIdx = 0
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024
    unitIdx++
  }
  return `${value.toFixed(1)} ${units[unitIdx]}`
}

export interface RegionRectCss {
  left: number
  top: number
  width: number
  height: number
}

export interface RegionCropPixels {
  sx: number
  sy: number
  sw: number
  sh: number
}

/**
 * 把区域选择覆盖层给出的 DIP 矩形换算成视频帧里的物理像素裁剪矩形。
 *
 * 覆盖层窗口内容尺寸（clientWidth/Height，DIP）与视频帧尺寸（videoWidth/Height，物理像素）
 * 描述的是同一块显示器，比例只能用「视频实际分辨率 / 覆盖层实际内容尺寸」换算——
 * devicePixelRatio 缩放与视频分辨率取整都可能引入 1~2px 偏差，不能拿 scaleFactor 硬乘。
 * 结果 clamp 到视频帧范围内，宽高至少 1px，保证 drawImage / MediaRecorder 参数合法。
 */
export function regionRectToCrop(
  rect: RegionRectCss,
  clientWidth: number,
  clientHeight: number,
  videoWidth: number,
  videoHeight: number
): RegionCropPixels {
  if (clientWidth <= 0 || clientHeight <= 0 || videoWidth <= 0 || videoHeight <= 0) {
    return { sx: 0, sy: 0, sw: 1, sh: 1 }
  }
  const scaleX = videoWidth / clientWidth
  const scaleY = videoHeight / clientHeight
  const sx = Math.round(rect.left * scaleX)
  const sy = Math.round(rect.top * scaleY)
  const sw = Math.round(rect.width * scaleX)
  const sh = Math.round(rect.height * scaleY)
  const clampedSx = Math.min(Math.max(0, sx), videoWidth - 1)
  const clampedSy = Math.min(Math.max(0, sy), videoHeight - 1)
  const clampedSw = Math.min(Math.max(1, sw), videoWidth - clampedSx)
  const clampedSh = Math.min(Math.max(1, sh), videoHeight - clampedSy)
  return { sx: clampedSx, sy: clampedSy, sw: clampedSw, sh: clampedSh }
}
