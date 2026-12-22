/**
 * 截图标注绘制模块：数据模型 + 纯绘制函数（不依赖 Vue / Electron）。
 *
 * 标注元素一律以「覆盖层 CSS 像素坐标」存储；预览与导出共用 drawElements：
 * - 预览：ctx 直接是覆盖层画布（含 DPR 缩放）；
 * - 导出：ctx 先 scale(物理/CSS 比) 再 translate(-裁剪原点)，同一份坐标直接复用。
 * 马赛克通过 pixel（整张截图的像素化画布 + 它在当前 ctx 里的映射区域）按圆点盖章实现。
 */

/** 标注工具类型（eraser 是交互行为，不产生元素）；覆盖层工具状态含橡皮擦 */
export type AnnoTool = 'rect' | 'ellipse' | 'line' | 'arrow' | 'pencil' | 'marker' | 'text' | 'mosaic'
export type OverlayTool = AnnoTool | 'eraser'

export interface AnnoPoint {
  x: number
  y: number
}

export interface AnnoElement {
  id: number
  tool: AnnoTool
  color: string
  /** 基准线宽（CSS px）；marker/mosaic 会按倍率放大 */
  size: number
  /** rect / ellipse / text 的包围盒（text 的 x,y 是左上角） */
  x?: number
  y?: number
  w?: number
  h?: number
  /** 线类工具的轨迹点 */
  points?: AnnoPoint[]
  /** 文字内容（可多行） */
  text?: string
  fontSize?: number
}

/** 标注色板（浅色打在深灰遮罩上也要看得清） */
export const ANNO_COLORS: readonly string[] = ['#ff4d4f', '#faad14', '#22c55e', '#3b82f6', '#ffffff', '#111827']

/** 线宽档位（CSS px） */
export const ANNO_SIZES: readonly number[] = [2, 4, 8]

/** 档位对应的文字字号 */
export const ANNO_FONT_SIZES: readonly number[] = [14, 18, 24]

/** 马赛克块大小（截图原始物理像素） */
const MOSAIC_BLOCK = 14

export interface PixelSource {
  /** 整张截图的像素化画布（未建好时为 null，退化为不绘制） */
  canvas: HTMLCanvasElement | null
  /** 完整截图在当前 ctx 坐标系里的映射区域 */
  dx: number
  dy: number
  dw: number
  dh: number
}

/** 用截图原图生成马赛克像素化画布（原图物理像素 → 按 MOSAIC_BLOCK 缩小） */
export function buildPixelCanvas(img: HTMLImageElement, block = MOSAIC_BLOCK): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const w = Math.max(1, Math.ceil(img.naturalWidth / block))
  const h = Math.max(1, Math.ceil(img.naturalHeight / block))
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')
  if (g) {
    g.imageSmoothingEnabled = true
    g.drawImage(img, 0, 0, w, h)
  }
  return canvas
}

function strokePoints(ctx: CanvasRenderingContext2D, points: AnnoPoint[]): void {
  ctx.beginPath()
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
}

/** 两点线段到点的最短距离（hitTest 用） */
function distToSegment(p: AnnoPoint, a: AnnoPoint, b: AnnoPoint): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** 估算文字元素的包围盒（提交时写入元素，供橡皮擦命中） */
export function textBounds(el: AnnoElement): { w: number; h: number } {
  const fontSize = el.fontSize ?? ANNO_FONT_SIZES[0] ?? 14
  const lines = (el.text ?? '').split('\n')
  const charW = Math.max(...lines.map((l) => l.length)) * fontSize * 0.6
  return { w: Math.max(20, charW), h: lines.length * fontSize * 1.3 }
}

/** 元素是否被点命中（橡皮擦用，tol 为额外容差） */
export function hitTest(el: AnnoElement, x: number, y: number, tol: number): boolean {
  const bx = el.x ?? 0
  const by = el.y ?? 0
  const bw = el.w ?? 0
  const bh = el.h ?? 0
  if (el.tool === 'rect' || el.tool === 'ellipse' || el.tool === 'text') {
    return x >= bx - tol && x <= bx + bw + tol && y >= by - tol && y <= by + bh + tol
  }
  const points = el.points ?? []
  const pad = tol + el.size / 2 + (el.tool === 'marker' ? el.size * 2 : 0)
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (a && b && distToSegment({ x, y }, a, b) <= pad) return true
  }
  return false
}

/**
 * 楔形箭头（截图工具常见样式）：杆从尾部细、向头部渐宽，末端接实心大三角。
 * 整体一个填充多边形：尾部半宽 w0 → 头部基座杆半宽 w1 → 头部底半宽 headW → 尖端。
 */
function drawTaperedArrow(
  ctx: CanvasRenderingContext2D,
  from: AnnoPoint,
  to: AnnoPoint,
  size: number,
  color: string
): void {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  if (len < 1) return
  const ux = dx / len
  const uy = dy / len
  const nx = -uy // 垂直方向
  const ny = ux
  // 比例基调：杆细、头紧凑（参考主流截图工具的箭头观感）
  const headW = Math.max(13, size * 3.4) // 头部底部半宽
  const w0 = Math.max(1.5, size * 0.9) // 尾部半宽：保证细档也有可见的杆
  const w1 = headW * 0.42 // 头部基座处的杆半宽，明显小于头，衔接出腰线
  const headLen = Math.min(Math.max(18, size * 5), len * 0.45) // 短箭头时头部不过半
  const base = { x: to.x - ux * headLen, y: to.y - uy * headLen }
  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(from.x + nx * w0, from.y + ny * w0)
  ctx.lineTo(base.x + nx * w1, base.y + ny * w1)
  ctx.lineTo(base.x + nx * headW, base.y + ny * headW)
  ctx.lineTo(to.x, to.y)
  ctx.lineTo(base.x - nx * headW, base.y - ny * headW)
  ctx.lineTo(base.x - nx * w1, base.y - ny * w1)
  ctx.lineTo(from.x - nx * w0, from.y - ny * w0)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/** 马赛克盖章：沿轨迹按半径步进插值补点（快速拖动不漏），圆形 clip 内画像素化图 */
function stampMosaic(
  ctx: CanvasRenderingContext2D,
  points: AnnoPoint[],
  radius: number,
  pixel: PixelSource
): void {
  if (!pixel.canvas || points.length === 0) return
  const src = pixel.canvas
  const stampAt = (p: AnnoPoint): void => {
    ctx.save()
    ctx.beginPath()
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
    ctx.clip()
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(src, pixel.dx, pixel.dy, pixel.dw, pixel.dh)
    ctx.restore()
  }
  const step = Math.max(2, radius / 2)
  let last: AnnoPoint | null = null
  for (const p of points) {
    if (!last) {
      stampAt(p)
      last = p
      continue
    }
    // 从上一个已盖位置向当前点按 step 步进，剩余不足 step 的留到下一段续走
    let dx = p.x - last.x
    let dy = p.y - last.y
    let dist = Math.hypot(dx, dy)
    while (dist >= step) {
      const next: AnnoPoint = { x: last.x + (dx / dist) * step, y: last.y + (dy / dist) * step }
      stampAt(next)
      last = next
      dx = p.x - last.x
      dy = p.y - last.y
      dist = Math.hypot(dx, dy)
    }
  }
}

/** 绘制单个元素（不做整体裁剪，由调用方控制裁剪区域） */
export function drawElement(ctx: CanvasRenderingContext2D, el: AnnoElement, pixel: PixelSource): void {
  ctx.save()
  ctx.strokeStyle = el.color
  ctx.fillStyle = el.color
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  switch (el.tool) {
    case 'rect': {
      ctx.lineWidth = el.size
      ctx.strokeRect(el.x ?? 0, el.y ?? 0, el.w ?? 0, el.h ?? 0)
      break
    }
    case 'ellipse': {
      const x = el.x ?? 0
      const y = el.y ?? 0
      ctx.lineWidth = el.size
      ctx.beginPath()
      ctx.ellipse(x + (el.w ?? 0) / 2, y + (el.h ?? 0) / 2, Math.max(1, (el.w ?? 0) / 2), Math.max(1, (el.h ?? 0) / 2), 0, 0, Math.PI * 2)
      ctx.stroke()
      break
    }
    case 'line': {
      const points = el.points ?? []
      if (points.length >= 2) {
        ctx.lineWidth = el.size
        strokePoints(ctx, points)
        ctx.stroke()
      }
      break
    }
    case 'arrow': {
      const points = el.points ?? []
      if (points.length >= 2) {
        const a = points[0]
        const b = points[points.length - 1]
        if (a && b) drawTaperedArrow(ctx, a, b, el.size, el.color)
      }
      break
    }
    case 'pencil': {
      const points = el.points ?? []
      if (points.length >= 2) {
        ctx.lineWidth = el.size
        strokePoints(ctx, points)
        ctx.stroke()
      }
      break
    }
    case 'marker': {
      const points = el.points ?? []
      if (points.length >= 2) {
        ctx.globalAlpha = 0.35
        ctx.lineWidth = el.size * 4
        strokePoints(ctx, points)
        ctx.stroke()
      }
      break
    }
    case 'text': {
      const fontSize = el.fontSize ?? ANNO_FONT_SIZES[0] ?? 14
      ctx.font = `600 ${fontSize}px sans-serif`
      ctx.textBaseline = 'top'
      const lines = (el.text ?? '').split('\n')
      lines.forEach((line, i) => ctx.fillText(line, el.x ?? 0, (el.y ?? 0) + i * fontSize * 1.3))
      break
    }
    case 'mosaic': {
      const points = el.points ?? []
      if (points.length >= 1) {
        stampMosaic(ctx, points, Math.max(6, el.size * 3), pixel)
      }
      break
    }
  }
  ctx.restore()
}

/** 绘制全部元素；clip 传入时只画裁剪区域内（预览时限定在框选区内） */
export function drawElements(
  ctx: CanvasRenderingContext2D,
  els: AnnoElement[],
  pixel: PixelSource,
  clip?: { x: number; y: number; w: number; h: number }
): void {
  ctx.save()
  if (clip) {
    ctx.beginPath()
    ctx.rect(clip.x, clip.y, clip.w, clip.h)
    ctx.clip()
  }
  for (const el of els) drawElement(ctx, el, pixel)
  ctx.restore()
}
