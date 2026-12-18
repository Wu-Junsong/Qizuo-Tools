import QRCode from 'qrcode'
import { describe, expect, it } from 'vitest'
import { decodeImageData } from './decoder'

/** 把 qrcode 生成的模块矩阵铺成 RGBA 像素（模拟图片） */
function matrixToImageData(text: string, scale = 4, quiet = 4): ImageData {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const size = qr.modules.size
  const dim = (size + quiet * 2) * scale
  const data = new Uint8ClampedArray(dim * dim * 4).fill(255)
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!qr.modules.data[row * size + col]) continue
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const y = (row + quiet) * scale + dy
          const x = (col + quiet) * scale + dx
          const idx = (y * dim + x) * 4
          data[idx] = 0
          data[idx + 1] = 0
          data[idx + 2] = 0
        }
      }
    }
  }
  return { data, width: dim, height: dim } as unknown as ImageData
}

describe('decodeImageData', () => {
  it('能识别出二维码内容', () => {
    const text = 'https://www.workbuddy.cn/tools?id=42'
    const result = decodeImageData(matrixToImageData(text))
    expect(result).not.toBeNull()
    expect(result?.text).toBe(text)
    expect(result?.format).toBe('QR_CODE')
  })

  it('纯白图片识别不到', () => {
    const dim = 64
    const data = new Uint8ClampedArray(dim * dim * 4).fill(255)
    const result = decodeImageData({ data, width: dim, height: dim } as unknown as ImageData)
    expect(result).toBeNull()
  })
})
