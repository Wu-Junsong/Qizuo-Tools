import { describe, expect, it } from 'vitest'
import { arrayBufferToBase64, formatRecordDuration, formatRecordSize, regionRectToCrop } from './record'

describe('arrayBufferToBase64', () => {
  it('空数组 → 空字符串', () => {
    expect(arrayBufferToBase64(new Uint8Array([]))).toBe('')
  })

  it('基本编码结果正确', () => {
    const bytes = new TextEncoder().encode('hello webm')
    expect(arrayBufferToBase64(bytes)).toBe(btoa('hello webm'))
  })

  it('超过单块长度（0x8000）时仍与整体编码一致', () => {
    const bytes = new Uint8Array(0x8000 + 37)
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256
    const expected = btoa(String.fromCharCode(...bytes.subarray(0, 512)))
    expect(arrayBufferToBase64(bytes.subarray(0, 512))).toBe(expected)
    // 全量大数组：与 Buffer 实现对比（node 环境下 btoa 与 Buffer.from(...,'base64') 等价）
    expect(Buffer.from(arrayBufferToBase64(bytes), 'base64')).toEqual(Buffer.from(bytes))
  })
})

describe('formatRecordDuration', () => {
  it('秒与分钟格式化', () => {
    expect(formatRecordDuration(0)).toBe('0:00')
    expect(formatRecordDuration(65_400)).toBe('1:05')
    expect(formatRecordDuration(600_000)).toBe('10:00')
  })

  it('负数按 0 处理', () => {
    expect(formatRecordDuration(-5)).toBe('0:00')
  })
})

describe('formatRecordSize', () => {
  it('B / KB / MB / GB 换算', () => {
    expect(formatRecordSize(512)).toBe('512 B')
    expect(formatRecordSize(2048)).toBe('2.0 KB')
    expect(formatRecordSize(1536 * 1024)).toBe('1.5 MB')
    expect(formatRecordSize(3.2 * 1024 ** 3)).toBe('3.2 GB')
  })

  it('非法输入返回占位符', () => {
    expect(formatRecordSize(-1)).toBe('-')
    expect(formatRecordSize(Number.NaN)).toBe('-')
  })
})

describe('regionRectToCrop', () => {
  it('DIP 矩形按视频实际分辨率换算成物理像素', () => {
    // 覆盖层 1280×720（DIP），视频帧 2560×1440（物理像素，2x）
    expect(regionRectToCrop({ left: 100, top: 50, width: 320, height: 240 }, 1280, 720, 2560, 1440)).toEqual({
      sx: 200,
      sy: 100,
      sw: 640,
      sh: 480
    })
  })

  it('非整数缩放（125%）下取整且不越界', () => {
    const crop = regionRectToCrop({ left: 3, top: 7, width: 100, height: 80 }, 1024, 768, 1280, 960)
    expect(crop.sx).toBe(Math.round(3 * 1.25))
    expect(crop.sy).toBe(Math.round(7 * 1.25))
    expect(crop.sw + crop.sx).toBeLessThanOrEqual(1280)
    expect(crop.sh + crop.sy).toBeLessThanOrEqual(960)
  })

  it('超出视频帧的矩形被 clamp 到合法范围', () => {
    expect(regionRectToCrop({ left: 1200, top: 600, width: 500, height: 500 }, 1280, 720, 2560, 1440)).toEqual({
      sx: 2400,
      sy: 1200,
      sw: 160,
      sh: 240
    })
    // 完全出界：起点被拉回最后一像素，宽高保底 1px
    expect(regionRectToCrop({ left: 2000, top: 1000, width: 50, height: 50 }, 1280, 720, 2560, 1440)).toEqual({
      sx: 2559,
      sy: 1439,
      sw: 1,
      sh: 1
    })
  })

  it('非法尺寸退化为最小合法矩形', () => {
    expect(regionRectToCrop({ left: 0, top: 0, width: 10, height: 10 }, 0, 720, 1280, 720)).toEqual({
      sx: 0,
      sy: 0,
      sw: 1,
      sh: 1
    })
  })
})
