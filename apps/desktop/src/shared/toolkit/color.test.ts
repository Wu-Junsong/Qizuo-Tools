import { describe, expect, it } from 'vitest'
import {
  clickToPixel,
  contrastColor,
  formatHsl,
  formatRgb,
  hexToRgb,
  normalizeHex,
  pixelToHex,
  rgbToHex,
  rgbToHsl
} from './color'

describe('normalizeHex', () => {
  it('支持 #RGB / #RRGGBB / 无井号', () => {
    expect(normalizeHex('#abc')).toBe('#AABBCC')
    expect(normalizeHex('0a84ff')).toBe('#0A84FF')
    expect(normalizeHex('  #0A84FF ')).toBe('#0A84FF')
  })

  it('非法输入返回 null', () => {
    expect(normalizeHex('#12345')).toBeNull()
    expect(normalizeHex('zzz')).toBeNull()
  })
})

describe('颜色转换', () => {
  it('HEX ↔ RGB 互转', () => {
    expect(hexToRgb('#0A84FF')).toEqual({ r: 10, g: 132, b: 255 })
    expect(rgbToHex({ r: 10, g: 132, b: 255 })).toBe('#0A84FF')
    expect(formatRgb({ r: 10, g: 132, b: 255 })).toBe('rgb(10, 132, 255)')
  })

  it('RGB → HSL', () => {
    expect(rgbToHsl({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 100, l: 50 })
    expect(rgbToHsl({ r: 0, g: 0, b: 0 })).toEqual({ h: 0, s: 0, l: 0 })
    expect(formatHsl({ h: 210, s: 100, l: 50 })).toBe('hsl(210, 100%, 50%)')
  })

  it('依据亮度选择前景色', () => {
    expect(contrastColor('#FFFFFF')).toBe('#000000')
    expect(contrastColor('#000000')).toBe('#FFFFFF')
  })
})

describe('截屏取色坐标换算', () => {
  it('按显示尺寸 → 原始尺寸的比例还原像素坐标', () => {
    // 2560×1440 的截图在页面上被缩放到 1280×720（缩放显示器 / 窄容器）
    const point = clickToPixel(
      300,
      200,
      { left: 100, top: 50, width: 1280, height: 720 },
      { width: 2560, height: 1440 }
    )
    expect(point).toEqual({ x: 400, y: 300 })
  })

  it('未缩放时坐标一一对应', () => {
    const point = clickToPixel(
      12,
      34,
      { left: 0, top: 0, width: 800, height: 600 },
      { width: 800, height: 600 }
    )
    expect(point).toEqual({ x: 12, y: 34 })
  })

  it('越界与非法尺寸返回 null', () => {
    expect(
      clickToPixel(-10, 0, { left: 0, top: 0, width: 800, height: 600 }, { width: 800, height: 600 })
    ).toBeNull()
    expect(
      clickToPixel(0, 0, { left: 0, top: 0, width: 0, height: 0 }, { width: 800, height: 600 })
    ).toBeNull()
    expect(
      clickToPixel(0, 0, { left: 0, top: 0, width: 800, height: 600 }, { width: 0, height: 0 })
    ).toBeNull()
  })

  it('从原始像素数据取色', () => {
    // 2×1 像素：红、绿
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255])
    expect(pixelToHex(data, 2, { x: 0, y: 0 })).toBe('#FF0000')
    expect(pixelToHex(data, 2, { x: 1, y: 0 })).toBe('#00FF00')
    expect(pixelToHex(data, 2, { x: 5, y: 0 })).toBeNull()
    expect(pixelToHex(data, 2, { x: 0, y: 9 })).toBeNull()
  })
})
