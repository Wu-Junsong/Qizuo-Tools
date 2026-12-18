/**
 * 条码 / 二维码识别（基于 @zxing/library）。
 *
 * 识别流程：图片 → 画布 → ImageData → ZXing 二值化 → 解码。
 * 透明背景会先铺白，避免深色/透明底图识别失败。
 *
 * 这里刻意从 `@zxing/library` 的深层路径按需引入：
 * 包根入口会连带打包所有「生成器（Writer）」与浏览器适配层，
 * 而本工具只需要「识别（Reader）」相关模块。
 */

import MultiFormatReader from '@zxing/library/esm/core/MultiFormatReader'
import BinaryBitmap from '@zxing/library/esm/core/BinaryBitmap'
import RGBLuminanceSource from '@zxing/library/esm/core/RGBLuminanceSource'
import HybridBinarizer from '@zxing/library/esm/core/common/HybridBinarizer'
import GlobalHistogramBinarizer from '@zxing/library/esm/core/common/GlobalHistogramBinarizer'
import BarcodeFormat from '@zxing/library/esm/core/BarcodeFormat'
import DecodeHintType from '@zxing/library/esm/core/DecodeHintType'

export interface ScanResult {
  /** 识别出的文本 */
  text: string
  /** 编码格式名（如 QR_CODE / CODE_128） */
  format: string
}

/** 参与识别的编码格式 */
const SUPPORTED_FORMATS = [
  BarcodeFormat.QR_CODE,
  BarcodeFormat.DATA_MATRIX,
  BarcodeFormat.AZTEC,
  BarcodeFormat.PDF_417,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.ITF
]

/** RGBA → 灰度（与 ZXing 浏览器端一致：0.299R + 0.587G + 0.114B） */
function toGrayscale(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height)
  let j = 0
  for (let i = 0; i < rgba.length; i += 4, j++) {
    const alpha = rgba[i + 3] ?? 255
    // 完全透明的像素按白色处理（条码图里的空白区域）
    if (alpha === 0) {
      out[j] = 0xff
      continue
    }
    const r = rgba[i] ?? 0
    const g = rgba[i + 1] ?? 0
    const b = rgba[i + 2] ?? 0
    out[j] = (306 * r + 601 * g + 117 * b + 0x200) >> 10
  }
  return out
}

/** 用 ImageData 识别；识别不到返回 null */
export function decodeImageData(imageData: ImageData): ScanResult | null {
  const hints = new Map<DecodeHintType, unknown>()
  hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_FORMATS)
  hints.set(DecodeHintType.TRY_HARDER, true)

  const reader = new MultiFormatReader()
  reader.setHints(hints)

  const { width, height } = imageData
  const source = new RGBLuminanceSource(toGrayscale(imageData.data, width, height), width, height)

  for (const binarizer of [new HybridBinarizer(source), new GlobalHistogramBinarizer(source)]) {
    try {
      const result = reader.decode(new BinaryBitmap(binarizer))
      const text = result.getText()
      if (!text) continue
      return {
        text,
        format: BarcodeFormat[result.getBarcodeFormat()] ?? 'UNKNOWN'
      }
    } catch {
      // 换一种二值化方式再试
    }
  }
  return null
}

/** 从图片 Blob 识别；识别不到返回 null */
export async function decodeBlob(blob: Blob): Promise<ScanResult | null> {
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    // 透明区域铺白，避免识别失败
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0)
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    return decodeImageData(imageData)
  } finally {
    bitmap.close()
  }
}

/** 二维码格式名 → 中文说明 */
export function describeFormat(format: string): string {
  const map: Record<string, string> = {
    QR_CODE: '二维码',
    DATA_MATRIX: 'Data Matrix',
    AZTEC: 'Aztec',
    PDF_417: 'PDF417',
    CODE_128: 'Code 128',
    CODE_39: 'Code 39',
    CODE_93: 'Code 93',
    EAN_13: 'EAN-13',
    EAN_8: 'EAN-8',
    UPC_A: 'UPC-A',
    UPC_E: 'UPC-E',
    ITF: 'ITF'
  }
  return map[format] ?? format
}
