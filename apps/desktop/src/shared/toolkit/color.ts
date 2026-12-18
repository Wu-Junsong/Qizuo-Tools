/** 颜色转换工具（纯函数，便于单测） */

export interface Rgb {
  r: number
  g: number
  b: number
}

export interface Hsl {
  h: number
  s: number
  l: number
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

/** 规范化 HEX：支持 #RGB / #RRGGBB / RRGGBB，非法返回 null */
export function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase()}`
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw.toUpperCase()}`
  return null
}

export function hexToRgb(hex: string): Rgb | null {
  const normalized = normalizeHex(hex)
  if (!normalized) return null
  const raw = normalized.slice(1)
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16)
  }
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const part = (v: number): string => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase()
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0)
        break
      case gn:
        h = (bn - rn) / d + 2
        break
      default:
        h = (rn - gn) / d + 4
    }
    h *= 60
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) }
}

export function formatRgb({ r, g, b }: Rgb): string {
  return `rgb(${r}, ${g}, ${b})`
}

export function formatHsl({ h, s, l }: Hsl): string {
  return `hsl(${h}, ${s}%, ${l}%)`
}

/** 依据背景亮度给出可读的前景色（黑或白） */
export function contrastColor(hex: string): '#000000' | '#FFFFFF' {
  const rgb = hexToRgb(hex)
  if (!rgb) return '#000000'
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255
  return luminance > 0.6 ? '#000000' : '#FFFFFF'
}

export interface PixelPoint {
  x: number
  y: number
}

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

/**
 * 把截图上的点击位置换算为原始像素坐标。
 *
 * 抓屏得到的是显示器的物理像素（如 2560×1440），但在页面上会被 CSS 缩放到容器宽度，
 * 直接用页面坐标取色会整体偏移；必须按「显示尺寸 → 原始尺寸」的比例还原，
 * 在缩放显示器（scaleFactor ≠ 1）上尤其关键。
 */
export function clickToPixel(
  clientX: number,
  clientY: number,
  rect: Rect,
  natural: { width: number; height: number }
): PixelPoint | null {
  if (rect.width <= 0 || rect.height <= 0) return null
  if (natural.width <= 0 || natural.height <= 0) return null
  const x = Math.floor(((clientX - rect.left) / rect.width) * natural.width)
  const y = Math.floor(((clientY - rect.top) / rect.height) * natural.height)
  if (x < 0 || y < 0 || x >= natural.width || y >= natural.height) return null
  return { x, y }
}

/**
 * 从 ImageData 中取一个像素的 HEX；越界返回 null。
 * 取色走原始像素而不是 CSS 缩放后的画面，保证颜色精确。
 */
export function pixelToHex(data: Uint8ClampedArray, width: number, point: PixelPoint): string | null {
  if (point.x < 0 || point.y < 0 || point.x >= width) return null
  const height = Math.floor(data.length / 4 / Math.max(1, width))
  if (point.y >= height) return null
  const i = (point.y * width + point.x) * 4
  return rgbToHex({ r: data[i] ?? 0, g: data[i + 1] ?? 0, b: data[i + 2] ?? 0 })
}
