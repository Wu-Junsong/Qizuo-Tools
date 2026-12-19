<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 放大镜取色覆盖层（每块显示器一个全屏窗口）。
 *
 * 背景是宿主刚抓的本屏画面；光标跟随一个放大镜（像素格 + 十字准星 + HEX 标签），
 * 单击即取该像素颜色，Esc / 右键取消。结果经 OVERLAY_DONE 交回主进程。
 */

/** 放大镜里每个屏幕像素的显示尺寸（px） */
const ZOOM = 14
/** 放大镜显示的像素格数（奇数，保证有中心格） */
const CELLS = 11
const LOUPE = ZOOM * CELLS

const imgEl = ref<HTMLImageElement | null>(null)
const loupeEl = ref<HTMLCanvasElement | null>(null)
const dataUrl = ref('')
const hover = ref<{ x: number; y: number } | null>(null)
const hoverHex = ref('')
const submitting = ref(false)

/** 本屏原始像素（图片加载后一次性读取，之后取色直接查表） */
let pixels: { data: Uint8ClampedArray; width: number; height: number } | null = null

const loupeStyle = computed(() => {
  const h = hover.value
  if (!h) return null
  const pad = 18
  const x = h.x + pad + LOUPE > window.innerWidth ? h.x - pad - LOUPE : h.x + pad
  const y = h.y + pad + LOUPE + 26 > window.innerHeight ? h.y - pad - LOUPE - 26 : h.y + pad
  return { left: `${x}px`, top: `${y}px` }
})

const hexStyle = computed(() => {
  const h = hover.value
  if (!h) return null
  const pad = 18
  const x = h.x + pad + LOUPE > window.innerWidth ? h.x - pad - LOUPE : h.x + pad
  const y = h.y + pad + LOUPE + 26 > window.innerHeight ? h.y - pad - LOUPE : h.y + pad + LOUPE
  return { left: `${x}px`, top: `${y}px` }
})

async function submit(payload: { cancelled: boolean; hex?: string }): Promise<void> {
  if (submitting.value) return
  submitting.value = true
  try {
    await window.qizuo?.overlay.done(payload)
  } finally {
    // 主进程收到结果后会关闭全部覆盖层；这里兜底防卡死
    submitting.value = false
  }
}

function cancel(): void {
  void submit({ cancelled: true })
}

/** CSS 坐标 → 截图原始像素坐标（截图与窗口 1:1 对应，仅存在 DPI 缩放） */
function pixelAt(cssX: number, cssY: number): { x: number; y: number } | null {
  const img = imgEl.value
  if (!img || !pixels) return null
  const x = Math.floor((cssX / img.clientWidth) * img.naturalWidth)
  const y = Math.floor((cssY / img.clientHeight) * img.naturalHeight)
  if (x < 0 || y < 0 || x >= pixels.width || y >= pixels.height) return null
  return { x, y }
}

function hexAt(point: { x: number; y: number }): string {
  if (!pixels) return ''
  const i = (point.y * pixels.width + point.x) * 4
  const r = pixels.data[i] ?? 0
  const g = pixels.data[i + 1] ?? 0
  const b = pixels.data[i + 2] ?? 0
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

/** 绘制放大镜：以命中像素为中心的 CELLS×CELLS 像素块，禁用平滑 + 像素格线 + 十字准星 */
function drawLoupe(point: { x: number; y: number }): void {
  const canvas = loupeEl.value
  const img = imgEl.value
  if (!canvas || !img) return
  const g = canvas.getContext('2d')
  if (!g) return
  g.imageSmoothingEnabled = false
  g.clearRect(0, 0, LOUPE, LOUPE)
  const half = Math.floor(CELLS / 2)
  // drawImage 源区域允许越界（越界部分透明），实现边缘处的取色
  g.drawImage(img, point.x - half, point.y - half, CELLS, CELLS, 0, 0, LOUPE, LOUPE)
  // 像素格线
  g.strokeStyle = 'rgba(255, 255, 255, 0.22)'
  g.lineWidth = 1
  for (let i = 1; i < CELLS; i += 1) {
    const p = i * ZOOM + 0.5
    g.beginPath()
    g.moveTo(p, 0)
    g.lineTo(p, LOUPE)
    g.stroke()
    g.beginPath()
    g.moveTo(0, p)
    g.lineTo(LOUPE, p)
    g.stroke()
  }
  // 中心格十字准星
  const cx = half * ZOOM
  const cy = half * ZOOM
  g.strokeStyle = '#FF3B30'
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(cx, 0)
  g.lineTo(cx, LOUPE)
  g.moveTo(0, cy)
  g.lineTo(LOUPE, cy)
  g.stroke()
}

function onMove(event: MouseEvent): void {
  const point = pixelAt(event.clientX, event.clientY)
  if (!point) {
    hover.value = null
    hoverHex.value = ''
    return
  }
  hover.value = { x: event.clientX, y: event.clientY }
  hoverHex.value = hexAt(point)
  drawLoupe(point)
}

function onClick(event: MouseEvent): void {
  const point = pixelAt(event.clientX, event.clientY)
  if (!point) return
  const hex = hexAt(point)
  if (!hex) return
  void submit({ cancelled: false, hex })
}

function onLoaded(): void {
  const img = imgEl.value
  if (!img) return
  const width = img.naturalWidth
  const height = img.naturalHeight
  if (!width || !height) return
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) return
  g.drawImage(img, 0, 0)
  pixels = { data: g.getImageData(0, 0, width, height).data, width, height }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') cancel()
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  const res = await window.qizuo?.overlay.get()
  if (!res || res.code !== 'OK' || !res.data || res.data.mode !== 'pick') {
    // 会话已结束或模式不符（竞态）：请求主进程关掉自己
    cancel()
    return
  }
  dataUrl.value = res.data.dataUrl
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="cp" @mousemove="onMove" @click="onClick" @contextmenu.prevent="cancel">
    <img ref="imgEl" :src="dataUrl" class="cp__img" alt="" draggable="false" @load="onLoaded" />
    <div class="cp__dim" />

    <canvas
      v-if="hover"
      ref="loupeEl"
      class="cp__loupe"
      :style="loupeStyle ?? {}"
      :width="LOUPE"
      :height="LOUPE"
    />
    <div v-if="hover && hoverHex" class="cp__hex" :style="hexStyle ?? {}">
      <span class="cp__hex-dot" :style="{ background: hoverHex }" />
      {{ hoverHex }}
    </div>

    <div class="cp__hint">单击取色 · Esc 或右键取消</div>
  </div>
</template>

<style scoped>
.cp {
  position: fixed;
  inset: 0;
  overflow: hidden;
  cursor: crosshair;
  user-select: none;
  background: #000;
}

.cp__img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.cp__dim {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.3);
  pointer-events: none;
}

.cp__loupe {
  position: absolute;
  border: 1px solid rgba(255, 255, 255, 0.85);
  border-radius: 6px;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
  background: #222;
  pointer-events: none;
  z-index: 2;
}

.cp__hex {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(28, 28, 30, 0.92);
  color: #fff;
  font-family: var(--qz-mono);
  font-size: 13px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  pointer-events: none;
  z-index: 2;
}

.cp__hex-dot {
  width: 12px;
  height: 12px;
  border-radius: 3px;
  border: 1px solid rgba(255, 255, 255, 0.6);
}

.cp__hint {
  position: absolute;
  left: 50%;
  bottom: 28px;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(28, 28, 30, 0.85);
  color: rgba(255, 255, 255, 0.85);
  font-size: 13px;
  pointer-events: none;
}
</style>
