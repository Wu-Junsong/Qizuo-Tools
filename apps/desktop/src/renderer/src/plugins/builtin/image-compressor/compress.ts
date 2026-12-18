export type OutputMime = 'image/jpeg' | 'image/png' | 'image/webp'

export interface CompressOptions {
  mime: OutputMime
  /** 0~1，仅 JPEG/WebP 有效 */
  quality: number
}

/** 纯渲染进程图片重编码（createImageBitmap + OffscreenCanvas/canvas），零原生依赖。 */
export async function compressImage(file: Blob, opts: CompressOptions): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  try {
    const { width, height } = bitmap
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法创建画布')
      if (opts.mime === 'image/jpeg') {
        ctx.fillStyle = 'rgb(255, 255, 255)'
        ctx.fillRect(0, 0, width, height)
      }
      ctx.drawImage(bitmap, 0, 0)
      return await canvas.convertToBlob({ type: opts.mime, quality: opts.quality })
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建画布')
    if (opts.mime === 'image/jpeg') {
      ctx.fillStyle = 'rgb(255, 255, 255)'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.drawImage(bitmap, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('图片编码失败'))),
        opts.mime,
        opts.quality
      )
    })
  } finally {
    bitmap.close()
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

export function ratioText(original: number, output: number): string {
  if (original <= 0) return '—'
  const ratio = Math.round((1 - output / original) * 100)
  return ratio >= 0 ? `减小 ${ratio}%` : `增大 ${Math.abs(ratio)}%`
}

export function isSupportedImage(file: File): boolean {
  return /^image\/(jpeg|png|webp|gif)$/i.test(file.type)
}

export function isHeic(file: File): boolean {
  return /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)
}
