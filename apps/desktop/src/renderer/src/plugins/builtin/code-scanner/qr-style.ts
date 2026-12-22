import QRCode from 'qrcode'

/**
 * 二维码美化渲染器：基于 QRCode.create 的模块矩阵自绘 canvas。
 *
 * 支持：纯色/渐变码点、码眼内外圈独立颜色与形状、背景色、居中 LOGO、
 * 上/下方文字（字体/加粗/字号/颜色）、预制边框（距离/颜色/线宽）。
 * 所有形状走 Path2D/roundRect，与 DPI 无关。
 */

export type QrDotStyle =
  | 'square' // 普通（方块）
  | 'small' // 小方块
  | 'dot' // 圆点
  | 'smallDot' // 小圆点
  | 'mixed' // 大小圆点
  | 'liquid' // 液化（相邻融合圆角）
  | 'lineH' // 横线（左右融合）
  | 'lineV' // 竖线（上下融合）
  | 'diamond' // 菱形
  | 'triangle' // 三角

export type QrEyeStyle = 'square' | 'rounded' | 'circle' | 'leaf'

export type QrFrameStyle = 'none' | 'square' | 'rounded' | 'corners' | 'dashed' | 'double' | 'diamond'

export type QrGradient = 'none' | 'h' | 'v' | 'diag'

export interface QrTextSpec {
  text: string
  /** CSS font-family 列表 */
  family: string
  bold: boolean
  size: number
  color: string
}

export interface QrLogoSpec {
  dataUrl: string
  /** LOGO 宽度占二维码内容宽度的百分比（10~40） */
  scale: number
  /** 白色圆角衬底 */
  roundedBg: boolean
}

export interface QrStyleSpec {
  size: number
  margin: number
  level: 'L' | 'M' | 'Q' | 'H'
  /** 码点颜色（渐变起点） */
  fg: string
  /** 渐变终点色 */
  fg2: string
  gradient: QrGradient
  eyeOuter: string
  eyeInner: string
  bg: string
  dotStyle: QrDotStyle
  eyeStyle: QrEyeStyle
  logo: QrLogoSpec | null
  textTop: QrTextSpec | null
  textBottom: QrTextSpec | null
  frame: QrFrameStyle
  frameColor: string
  frameWidth: number
  framePadding: number
}

export const QR_DOT_STYLES: Array<{ value: QrDotStyle; label: string }> = [
  { value: 'square', label: '普通' },
  { value: 'small', label: '小方块' },
  { value: 'dot', label: '圆点' },
  { value: 'smallDot', label: '小圆点' },
  { value: 'mixed', label: '大小圆点' },
  { value: 'liquid', label: '液化' },
  { value: 'lineH', label: '横线' },
  { value: 'lineV', label: '竖线' },
  { value: 'diamond', label: '菱形' },
  { value: 'triangle', label: '三角' }
]

export const QR_EYE_STYLES: Array<{ value: QrEyeStyle; label: string }> = [
  { value: 'square', label: '方形' },
  { value: 'rounded', label: '圆角' },
  { value: 'circle', label: '圆形' },
  { value: 'leaf', label: '叶形' }
]

export const QR_FRAME_STYLES: Array<{ value: QrFrameStyle; label: string }> = [
  { value: 'none', label: '无边框' },
  { value: 'square', label: '直角' },
  { value: 'rounded', label: '圆角' },
  { value: 'corners', label: '四角括号' },
  { value: 'dashed', label: '虚线' },
  { value: 'double', label: '双线' },
  { value: 'diamond', label: '菱形装饰' }
]

export const QR_FONTS: Array<{ label: string; value: string }> = [
  { label: '默认', value: "system-ui, sans-serif" },
  { label: '黑体', value: "'Microsoft YaHei', 'PingFang SC', sans-serif" },
  { label: '宋体', value: "'SimSun', serif" },
  { label: '楷体', value: "'KaiTi', 'STKaiti', serif" },
  { label: '等宽', value: "Consolas, 'Courier New', monospace" }
]

interface ModuleGrid {
  n: number
  /** 第 r 行第 c 列是否为暗模块 */
  dark(r: number, c: number): boolean
}

/** 伪随机（同一坐标每次渲染结果一致，避免重绘闪烁） */
function hash01(x: number, y: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return h - Math.floor(h)
}

/** 单个码点路径 */
function dotPath(g: CanvasRenderingContext2D, style: QrDotStyle, x: number, y: number, c: number, darkL: boolean, darkR: boolean, darkU: boolean, darkD: boolean, seed: number): void {
  g.beginPath()
  switch (style) {
    case 'square':
      g.rect(x, y, c, c)
      break
    case 'small':
      g.rect(x + c * 0.1, y + c * 0.1, c * 0.8, c * 0.8)
      break
    case 'dot':
      g.arc(x + c / 2, y + c / 2, c * 0.5, 0, Math.PI * 2)
      break
    case 'smallDot':
      g.arc(x + c / 2, y + c / 2, c * 0.35, 0, Math.PI * 2)
      break
    case 'mixed':
      g.arc(x + c / 2, y + c / 2, c * (0.3 + hash01(x + seed, y) * 0.2), 0, Math.PI * 2)
      break
    case 'diamond':
      g.moveTo(x + c / 2, y)
      g.lineTo(x + c, y + c / 2)
      g.lineTo(x + c / 2, y + c)
      g.lineTo(x, y + c / 2)
      g.closePath()
      break
    case 'triangle':
      g.moveTo(x + c / 2, y)
      g.lineTo(x + c, y + c * 0.9)
      g.lineTo(x, y + c * 0.9)
      g.closePath()
      break
    case 'liquid': {
      // 相邻都有码的一侧不圆角，形成融合块
      const r = c / 2
      const tl = !darkL && !darkU
      const tr = !darkR && !darkU
      const br = !darkR && !darkD
      const bl = !darkL && !darkD
      g.moveTo(x + (tl ? r : 0), y)
      g.lineTo(x + c - (tr ? r : 0), y)
      g.arcTo(x + c, y, x + c, y + (tr ? r : 0), tr ? r : 0.001)
      g.lineTo(x + c, y + c - (br ? r : 0))
      g.arcTo(x + c, y + c, x + c - (br ? r : 0), y + c, br ? r : 0.001)
      g.lineTo(x + (bl ? r : 0), y + c)
      g.arcTo(x, y + c, x, y + c - (bl ? r : 0), bl ? r : 0.001)
      g.lineTo(x, y + (tl ? r : 0))
      g.arcTo(x, y, x + (tl ? r : 0), y, tl ? r : 0.001)
      g.closePath()
      break
    }
    case 'lineH': {
      // 左右融合：没邻居的一端收圆
      const r = c / 2
      const x0 = darkL ? x : x + r
      const x1 = darkR ? x + c : x + c - r
      g.roundRect(x0, y + c * 0.15, Math.max(1, x1 - x0), c * 0.7, r)
      break
    }
    case 'lineV': {
      const r = c / 2
      const y0 = darkU ? y : y + r
      const y1 = darkD ? y + c : y + c - r
      g.roundRect(x + c * 0.15, y0, c * 0.7, Math.max(1, y1 - y0), r)
      break
    }
  }
  g.fill()
}

/** 码眼：7×7 外圈（描边环）+ 3×3 内芯 */
function drawEye(g: CanvasRenderingContext2D, style: QrEyeStyle, x: number, y: number, c: number, outer: string, inner: string): void {
  g.save()
  g.strokeStyle = outer
  g.fillStyle = inner
  g.lineWidth = c
  const ringRect = { x: x + c / 2, y: y + c / 2, w: 6 * c, h: 6 * c }
  const stroke = (): void => {
    if (style === 'square') g.strokeRect(ringRect.x, ringRect.y, ringRect.w, ringRect.h)
    else if (style === 'rounded') {
      g.beginPath()
      g.roundRect(ringRect.x, ringRect.y, ringRect.w, ringRect.h, 2 * c)
      g.stroke()
    } else if (style === 'circle') {
      g.beginPath()
      g.arc(ringRect.x + ringRect.w / 2, ringRect.y + ringRect.h / 2, 3 * c, 0, Math.PI * 2)
      g.stroke()
    } else {
      g.beginPath()
      g.roundRect(ringRect.x, ringRect.y, ringRect.w, ringRect.h, [2 * c, 2 * c, 0, 0])
      g.stroke()
    }
  }
  stroke()
  const cx = x + 3.5 * c
  const cy = y + 3.5 * c
  g.beginPath()
  if (style === 'square') g.rect(cx - 1.5 * c, cy - 1.5 * c, 3 * c, 3 * c)
  else if (style === 'rounded') g.roundRect(cx - 1.5 * c, cy - 1.5 * c, 3 * c, 3 * c, c)
  else if (style === 'circle') g.arc(cx, cy, 1.5 * c, 0, Math.PI * 2)
  else g.roundRect(cx - 1.5 * c, cy - 1.5 * c, 3 * c, 3 * c, [c, c, 0, 0])
  g.fill()
  g.restore()
}

function drawFrame(g: CanvasRenderingContext2D, spec: QrStyleSpec, x: number, y: number, w: number, h: number): void {
  const lw = spec.frameWidth
  g.save()
  g.strokeStyle = spec.frameColor
  g.fillStyle = spec.frameColor
  g.lineWidth = lw
  const inset = lw / 2
  const rect = { x: x + inset, y: y + inset, w: w - lw, h: h - lw }
  switch (spec.frame) {
    case 'square':
      g.strokeRect(rect.x, rect.y, rect.w, rect.h)
      break
    case 'rounded':
      g.beginPath()
      g.roundRect(rect.x, rect.y, rect.w, rect.h, 14)
      g.stroke()
      break
    case 'corners': {
      const L = Math.min(28, w / 4)
      const corners: Array<[number, number, number, number]> = [
        [rect.x, rect.y, 1, 1],
        [rect.x + rect.w, rect.y, -1, 1],
        [rect.x, rect.y + rect.h, 1, -1],
        [rect.x + rect.w, rect.y + rect.h, -1, -1]
      ]
      for (const [cx, cy, sx, sy] of corners) {
        g.beginPath()
        g.moveTo(cx + sx * L, cy)
        g.lineTo(cx, cy)
        g.lineTo(cx, cy + sy * L)
        g.stroke()
      }
      break
    }
    case 'dashed':
      g.setLineDash([lw * 3, lw * 2.4])
      g.beginPath()
      g.roundRect(rect.x, rect.y, rect.w, rect.h, 12)
      g.stroke()
      g.setLineDash([])
      break
    case 'double': {
      g.strokeRect(rect.x, rect.y, rect.w, rect.h)
      const g2 = Math.min(6, lw * 2)
      g.strokeRect(rect.x + g2, rect.y + g2, rect.w - 2 * g2, rect.h - 2 * g2)
      break
    }
    case 'diamond': {
      const cx = x + w / 2
      const cy = y + h / 2
      const R = Math.min(w, h) * 0.14
      g.save()
      g.translate(cx, cy)
      g.rotate(Math.PI / 4)
      g.strokeRect(-R, -R, 2 * R, 2 * R)
      g.restore()
      break
    }
  }
  g.restore()
}

function drawText(g: CanvasRenderingContext2D, spec: QrTextSpec, cx: number, baselineY: number): void {
  g.save()
  g.font = `${spec.bold ? 'bold ' : ''}${spec.size}px ${spec.family}`
  g.fillStyle = spec.color
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(spec.text, cx, baselineY)
  g.restore()
}

const logoCache = new Map<string, HTMLImageElement>()

async function loadLogo(dataUrl: string): Promise<HTMLImageElement> {
  const hit = logoCache.get(dataUrl)
  if (hit) return hit
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('LOGO 图片加载失败'))
    img.src = dataUrl
  })
  logoCache.set(dataUrl, img)
  return img
}

/** 渲染美化二维码到 canvas（canvas 尺寸由内容决定并写回） */
export async function renderStyledQr(canvas: HTMLCanvasElement, text: string, spec: QrStyleSpec): Promise<void> {
  const qr = QRCode.create(text, { errorCorrectionLevel: spec.level })
  const n = qr.modules.size
  const data = qr.modules.data
  const grid: ModuleGrid = {
    n,
    dark: (r, c) => r >= 0 && r < n && c >= 0 && c < n && data[r * n + c] === 1
  }

  // 几何布局：cell 由基础尺寸反推；边框与文字占额外空间
  const cell = Math.max(1.5, spec.size / (n + 2 * spec.margin))
  const m = spec.margin * cell
  const contentW = n * cell + 2 * m
  const contentH = contentW
  const lw = spec.frame === 'none' ? 0 : spec.frameWidth
  const pad = spec.frame === 'none' ? 0 : spec.framePadding
  const textTopH = spec.textTop ? spec.textTop.size + 14 : 0
  const textBottomH = spec.textBottom ? spec.textBottom.size + 14 : 0
  const outerW = Math.ceil(contentW + 2 * (pad + lw))
  const outerH = Math.ceil(contentH + 2 * (pad + lw) + textTopH + textBottomH)

  canvas.width = outerW
  canvas.height = outerH
  const g = canvas.getContext('2d')
  if (!g) throw new Error('无法创建画布')

  // 背景
  g.fillStyle = spec.bg
  g.fillRect(0, 0, outerW, outerH)

  // 边框（围绕二维码内容区）
  const frameX = lw / 2
  const frameY = textTopH + lw / 2
  if (spec.frame !== 'none') {
    drawFrame(g, spec, frameX, frameY, outerW - lw, outerH - textTopH - textBottomH - lw)
  }

  // 码点区域原点
  const ox = frameX + lw / 2 + pad + m
  const oy = frameY + lw / 2 + pad + m

  // 码点填充色（可选渐变）
  let fill: string | CanvasGradient = spec.fg
  if (spec.gradient !== 'none') {
    const grad =
      spec.gradient === 'h'
        ? g.createLinearGradient(ox, oy, ox + n * cell, oy)
        : spec.gradient === 'v'
          ? g.createLinearGradient(ox, oy, ox, oy + n * cell)
          : g.createLinearGradient(ox, oy, ox + n * cell, oy + n * cell)
    grad.addColorStop(0, spec.fg)
    grad.addColorStop(1, spec.fg2)
    fill = grad
  }
  g.fillStyle = fill

  // 码眼外接框（供跳过）
  const eyeSize = 7 * cell
  const eyes: Array<[number, number]> = [
    [0, 0],
    [(n - 7) * cell, 0],
    [0, (n - 7) * cell]
  ]
  const inEye = (px: number, py: number): boolean =>
    eyes.some(([ex, ey]) => px >= ex - cell / 2 && px < ex + eyeSize + cell / 2 && py >= ey - cell / 2 && py < ey + eyeSize + cell / 2)

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!grid.dark(r, c)) continue
      const px = ox + c * cell
      const py = oy + r * cell
      if (inEye(px, py)) continue
      dotPath(
        g,
        spec.dotStyle,
        px,
        py,
        cell,
        grid.dark(r, c - 1),
        grid.dark(r, c + 1),
        grid.dark(r - 1, c),
        grid.dark(r + 1, c),
        7
      )
    }
  }

  // 码眼
  for (const [ex, ey] of eyes) {
    drawEye(g, spec.eyeStyle, ox + ex, oy + ey, cell, spec.eyeOuter, spec.eyeInner)
  }

  // LOGO
  if (spec.logo && spec.logo.dataUrl) {
    try {
      const img = await loadLogo(spec.logo.dataUrl)
      const logoW = contentW * (Math.min(40, Math.max(10, spec.logo.scale)) / 100)
      const logoH = (img.naturalHeight / img.naturalWidth) * logoW
      const lx = ox + (n * cell - logoW) / 2
      const ly = oy + (n * cell - logoH) / 2
      if (spec.logo.roundedBg) {
        g.save()
        g.fillStyle = spec.bg
        const padBg = logoW * 0.12
        g.beginPath()
        g.roundRect(lx - padBg, ly - padBg, logoW + 2 * padBg, logoH + 2 * padBg, (logoH + 2 * padBg) * 0.18)
        g.fill()
        g.restore()
      }
      g.drawImage(img, lx, ly, logoW, logoH)
    } catch {
      // LOGO 加载失败：跳过，不影响码本身
    }
  }

  // 上/下方文字
  if (spec.textTop) drawText(g, spec.textTop, outerW / 2, textTopH / 2 + 2)
  if (spec.textBottom) drawText(g, spec.textBottom, outerW / 2, outerH - textBottomH / 2 - 2)
}
