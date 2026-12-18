<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import type { ScreenSnapshot } from '@qizuo/plugin-sdk'
import {
  AddOutline,
  ColorPaletteOutline,
  CopyOutline,
  NAlert,
  NButton,
  NEmpty,
  NIcon,
  NInput,
  NModal,
  RefreshOutline
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import {
  clickToPixel,
  contrastColor,
  formatHsl,
  formatRgb,
  hexToRgb,
  normalizeHex,
  pixelToHex,
  rgbToHsl,
  type PixelPoint
} from '@shared/toolkit/color'

interface EyeDropperResult {
  sRGBHex: string
}
interface EyeDropperInstance {
  open(options?: { signal?: AbortSignal }): Promise<EyeDropperResult>
}
interface EyeDropperCtor {
  new (): EyeDropperInstance
}

/** 放大镜取样窗口边长（像素格数） */
const ZOOM_SIZE = 9

const ctx = useToolContext()
const toast = useToastStore()

const current = ref('#0A84FF')
const manualInput = ref('#0A84FF')
const palette = ref<string[]>([])
const recent = ref<string[]>([])
const error = ref('')
const busy = ref(false)

const showSnapshot = ref(false)
const capturing = ref(false)
const snapshot = ref<ScreenSnapshot | null>(null)
const snapshotImg = ref<HTMLImageElement | null>(null)
const zoomCanvas = ref<HTMLCanvasElement | null>(null)
/** 截图原始像素数据（一次性读取，之后 mousemove 直接查表） */
const pixels = ref<{ data: Uint8ClampedArray; width: number; height: number } | null>(null)
/** 鼠标当前指向的像素 */
const hoverPoint = ref<PixelPoint | null>(null)
/** 鼠标在图片上的位置（CSS 像素，用于定位放大镜） */
const hoverOffset = ref<{ x: number; y: number } | null>(null)

const rgb = computed(() => hexToRgb(current.value))
const hsl = computed(() => (rgb.value ? rgbToHsl(rgb.value) : { h: 0, s: 0, l: 0 }))
const textColor = computed(() => contrastColor(current.value))
const eyeDropperSupported = computed(
  () => typeof (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper === 'function'
)
const hoverHex = computed(() => {
  const px = pixels.value
  const point = hoverPoint.value
  if (!px || !point) return null
  return pixelToHex(px.data, px.width, point)
})
const zoomStyle = computed(() => {
  const offset = hoverOffset.value
  if (!offset) return { display: 'none' }
  return { left: `${offset.x}px`, top: `${offset.y}px` }
})

/* ------------------------------ 持久化 ------------------------------ */

async function loadPalette(): Promise<void> {
  try {
    const saved = await ctx.storage.get<string[]>('palette')
    palette.value = Array.isArray(saved) ? saved.filter((c) => normalizeHex(c)) : []
    const savedRecent = await ctx.storage.get<string[]>('recent')
    recent.value = Array.isArray(savedRecent) ? savedRecent.filter((c) => normalizeHex(c)) : []
  } catch {
    palette.value = []
    recent.value = []
  }
}

async function persistPalette(): Promise<void> {
  try {
    await ctx.storage.set('palette', palette.value)
    await ctx.storage.set('recent', recent.value)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存调色板失败'
  }
}

/* ------------------------------ 取色 ------------------------------ */

function applyColor(hex: string): void {
  const normalized = normalizeHex(hex)
  if (!normalized) return
  current.value = normalized
  manualInput.value = normalized
  recent.value = [normalized, ...recent.value.filter((c) => c !== normalized)].slice(0, 24)
  void persistPalette()
}

/**
 * 系统取色器（Chromium EyeDropper）：点哪取哪。
 * 注意：Electron 下该取色器只在当前 web contents 覆盖的区域内取样，
 * 也就是「只能取窗口里的颜色」，窗口外取不到 —— 跨窗口取色请用「屏幕取色」。
 */
async function pickByEyeDropper(): Promise<void> {
  error.value = ''
  const Ctor = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper
  if (!Ctor) {
    error.value = '当前环境不支持系统取色，请改用「屏幕取色」'
    return
  }
  busy.value = true
  try {
    const result = await new Ctor().open()
    if (result?.sRGBHex) applyColor(result.sRGBHex)
  } catch (err) {
    // 用户按 Esc 取消属于正常路径
    const message = err instanceof Error ? err.message : ''
    if (!/cancel/i.test(message)) error.value = message || '取色失败'
  } finally {
    busy.value = false
  }
}

/**
 * 屏幕取色：抓取鼠标所在显示器的完整画面，在截图上点选像素。
 *
 * 关键点：`hideWindows: true` —— 抓屏前宿主会先隐藏本应用的全部窗口、等系统重绘再截图，
 * 于是截图里没有自己的界面，取色范围真正覆盖到窗口之外的桌面与其他应用。
 * （不隐藏窗口时，本应用会把自己的界面一起拍进去，窗外区域全被自己的窗口挡住。）
 */
async function openSnapshot(): Promise<void> {
  error.value = ''
  busy.value = true
  capturing.value = true
  try {
    const snap = await ctx.screenColor.snapshot({ hideWindows: true, hideDelayMs: 260 })
    if (!snap || !snap.dataUrl) throw new Error('未获取到屏幕画面')
    snapshot.value = snap
    pixels.value = null
    hoverPoint.value = null
    hoverOffset.value = null
    // 抓屏期间宿主隐藏过本应用窗口，等它完全恢复显示后再弹层，
    // 否则窗口刚恢复时弹层的过渡动画可能停在半途（Chromium 会暂停隐藏页面的动画）
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 120))
    showSnapshot.value = true
  } catch (err) {
    error.value = err instanceof Error ? err.message : '截取屏幕失败'
  } finally {
    capturing.value = false
    busy.value = false
  }
}

/** 截图加载完成后一次性读取原始像素，之后取色直接查表（不必每次重绘 canvas） */
function onSnapshotLoaded(): void {
  const img = snapshotImg.value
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
  const imageData = g.getImageData(0, 0, width, height)
  pixels.value = { data: imageData.data, width, height }
}

/** 构造放大镜用的取样窗口（以命中点为中心的 ZOOM_SIZE × ZOOM_SIZE 像素块） */
function buildZoomImage(point: PixelPoint): ImageData | null {
  const px = pixels.value
  if (!px) return null
  const out = new ImageData(ZOOM_SIZE, ZOOM_SIZE)
  const half = (ZOOM_SIZE - 1) / 2
  for (let dy = 0; dy < ZOOM_SIZE; dy += 1) {
    for (let dx = 0; dx < ZOOM_SIZE; dx += 1) {
      const sx = point.x + dx - half
      const sy = point.y + dy - half
      const di = (dy * ZOOM_SIZE + dx) * 4
      if (sx < 0 || sy < 0 || sx >= px.width || sy >= px.height) {
        out.data[di + 3] = 0
        continue
      }
      const si = (sy * px.width + sx) * 4
      out.data[di] = px.data[si] ?? 0
      out.data[di + 1] = px.data[si + 1] ?? 0
      out.data[di + 2] = px.data[si + 2] ?? 0
      out.data[di + 3] = 255
    }
  }
  return out
}

function onSnapshotMove(event: MouseEvent): void {
  const img = snapshotImg.value
  const px = pixels.value
  if (!img || !px) return
  const rect = img.getBoundingClientRect()
  const point = clickToPixel(event.clientX, event.clientY, rect, { width: px.width, height: px.height })
  if (!point) {
    hoverPoint.value = null
    hoverOffset.value = null
    return
  }
  hoverPoint.value = point
  hoverOffset.value = { x: event.clientX - rect.left, y: event.clientY - rect.top }
  const zoom = zoomCanvas.value
  const zoomData = buildZoomImage(point)
  if (zoom && zoomData) {
    const g = zoom.getContext('2d')
    g?.putImageData(zoomData, 0, 0)
  }
}

function onSnapshotClick(event: MouseEvent): void {
  const img = snapshotImg.value
  const px = pixels.value
  if (!img || !px) return
  const rect = img.getBoundingClientRect()
  const point = clickToPixel(event.clientX, event.clientY, rect, { width: px.width, height: px.height })
  if (!point) return
  const hex = pixelToHex(px.data, px.width, point)
  if (!hex) return
  applyColor(hex)
  showSnapshot.value = false
  toast.success(`已取色 ${hex}`)
}

function closeSnapshot(): void {
  showSnapshot.value = false
  hoverPoint.value = null
  hoverOffset.value = null
}

/* ------------------------------ 调色板 ------------------------------ */

async function addToPalette(): Promise<void> {
  const hex = normalizeHex(current.value)
  if (!hex) return
  if (palette.value.includes(hex)) {
    toast.info('该颜色已在调色板中')
    return
  }
  palette.value = [hex, ...palette.value]
  await persistPalette()
  toast.success('已加入调色板')
}

async function removeFromPalette(hex: string): Promise<void> {
  palette.value = palette.value.filter((c) => c !== hex)
  await persistPalette()
}

async function clearPalette(): Promise<void> {
  palette.value = []
  recent.value = []
  await persistPalette()
  toast.success('已清空调色板')
}

function onManualInput(value: string): void {
  manualInput.value = value
  const normalized = normalizeHex(value)
  if (normalized) applyColor(normalized)
}

async function copyValue(text: string, label: string): Promise<void> {
  const ok = await copyText(text)
  if (ok) toast.success(`已复制${label}`)
  else toast.error('复制失败')
}

onMounted(() => {
  void loadPalette()
})
</script>

<template>
  <div class="color-tool">
    <!-- 当前颜色 -->
    <div class="color-tool__hero" :style="{ background: current }">
      <span class="color-tool__hero-hex" :style="{ color: textColor }">{{ current }}</span>
      <span class="color-tool__hero-name" :style="{ color: textColor }">当前取色</span>
    </div>

    <div class="color-tool__actions">
      <n-button type="primary" :loading="busy" @click="openSnapshot">
        <template #icon>
          <n-icon :size="16" :component="ColorPaletteOutline" />
        </template>
        屏幕取色
      </n-button>
      <n-button v-if="eyeDropperSupported" :loading="busy" @click="pickByEyeDropper">
        系统取色器
      </n-button>
      <n-button quaternary @click="addToPalette">
        <template #icon>
          <n-icon :size="16" :component="AddOutline" />
        </template>
        加入调色板
      </n-button>
    </div>

    <n-alert v-if="error" type="error" :bordered="false" :title="error" />
    <p class="qz-hint">
      「屏幕取色」会先隐藏本应用窗口再抓取整块屏幕，因此<b>可以取到窗口之外的桌面与其他应用</b>上的颜色；「系统取色器」受浏览器限制，只能取本窗口内的颜色。
    </p>

    <!-- 格式 -->
    <div class="color-tool__panel">
      <div class="color-tool__field">
        <span class="color-tool__label">HEX</span>
        <n-input :value="manualInput" size="small" @update:value="onManualInput">
          <template #prefix>
            <span class="color-tool__dot" :style="{ background: current }" />
          </template>
        </n-input>
        <n-button text size="tiny" @click="copyValue(current, 'HEX')">
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
        </n-button>
      </div>
      <div class="color-tool__field">
        <span class="color-tool__label">RGB</span>
        <n-input :value="rgb ? formatRgb(rgb) : ''" size="small" readonly />
        <n-button text size="tiny" @click="copyValue(rgb ? formatRgb(rgb) : '', 'RGB')">
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
        </n-button>
      </div>
      <div class="color-tool__field">
        <span class="color-tool__label">HSL</span>
        <n-input :value="formatHsl(hsl)" size="small" readonly />
        <n-button text size="tiny" @click="copyValue(formatHsl(hsl), 'HSL')">
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
        </n-button>
      </div>
    </div>

    <!-- 调色板（长期保存） -->
    <section class="color-tool__section">
      <div class="color-tool__section-head">
        <span class="color-tool__section-title">调色板（{{ palette.length }}）· 保存在本地，长期可用</span>
        <n-button v-if="palette.length > 0" text size="tiny" @click="clearPalette">清空</n-button>
      </div>
      <div v-if="palette.length > 0" class="color-tool__swatches">
        <div v-for="hex in palette" :key="hex" class="color-tool__swatch" :style="{ background: hex }">
          <button type="button" class="color-tool__swatch-hit" :title="hex" @click="applyColor(hex)">
            <span class="color-tool__swatch-hex" :style="{ color: contrastColor(hex) }">{{ hex }}</span>
          </button>
          <button type="button" class="color-tool__swatch-del" title="移除" @click="removeFromPalette(hex)">
            ×
          </button>
        </div>
      </div>
      <n-empty v-else description="还没有收藏的颜色" size="small">
        <template #extra>
          <p class="qz-hint">取色后点「加入调色板」，颜色会长期保存下来</p>
        </template>
      </n-empty>
    </section>

    <!-- 最近取色 -->
    <section v-if="recent.length > 0" class="color-tool__section">
      <div class="color-tool__section-head">
        <span class="color-tool__section-title">最近取色</span>
      </div>
      <div class="color-tool__swatches color-tool__swatches--small">
        <button
          v-for="hex in recent"
          :key="hex"
          type="button"
          class="color-tool__swatch-hit"
          :style="{ background: hex }"
          :title="hex"
          @click="applyColor(hex)"
        >
          <span class="color-tool__swatch-hex" :style="{ color: contrastColor(hex) }">{{ hex }}</span>
        </button>
      </div>
    </section>

    <!-- 截屏取色弹层 -->
    <n-modal
      v-model:show="showSnapshot"
      :mask-closable="false"
      preset="card"
      class="color-tool__modal"
      title="在截图上点击取色"
      style="width: min(94vw, 1200px)"
      @after-leave="closeSnapshot"
    >
      <div class="color-tool__shot">
        <div class="color-tool__shot-inner">
          <img
            ref="snapshotImg"
            :src="snapshot?.dataUrl"
            alt="屏幕截图，点击取色"
            draggable="false"
            @load="onSnapshotLoaded"
            @mousemove="onSnapshotMove"
            @click="onSnapshotClick"
          />
          <canvas
            ref="zoomCanvas"
            class="color-tool__zoom"
            :style="zoomStyle"
            :width="ZOOM_SIZE"
            :height="ZOOM_SIZE"
          />
        </div>
      </div>
      <div class="color-tool__shot-foot">
        <span class="color-tool__shot-info">
          {{ snapshot ? `${snapshot.width} × ${snapshot.height} 像素` : '' }}
          <template v-if="hoverHex">
            · 当前 {{ hoverHex }}
          </template>
        </span>
        <span class="color-tool__shot-actions">
          <n-button size="small" :loading="capturing" @click="openSnapshot">
            <template #icon>
              <n-icon :size="14" :component="RefreshOutline" />
            </template>
            重新抓取
          </n-button>
          <n-button size="small" quaternary @click="closeSnapshot">取消</n-button>
        </span>
      </div>
      <p class="qz-hint">点击画面中的任意位置即可取色（移动鼠标可放大查看像素），Esc 关闭。</p>
    </n-modal>
  </div>
</template>

<style scoped>
.color-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.color-tool__hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 132px;
  border-radius: var(--qz-r-lg);
  border: 1px solid var(--qz-border);
  transition: background 0.15s ease;
}

.color-tool__hero-hex {
  font-family: var(--qz-mono);
  font-size: 30px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.color-tool__hero-name {
  font-size: var(--qz-fs-xs);
  opacity: 0.75;
}

.color-tool__actions {
  display: flex;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.color-tool__panel {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.color-tool__field {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.color-tool__field :deep(.n-input) {
  flex: 1;
}

/* 字段名（HEX / RGB / HSL）：固定宽度，仅用于短标签 */
.color-tool__label {
  width: 44px;
  flex: none;
  font-size: var(--qz-fs-xs);
  font-weight: 700;
  color: var(--qz-text-3);
  letter-spacing: 0.06em;
}

/* 区块标题：不限宽，长标题正常横向排版，不逐字竖排 */
.color-tool__section-title {
  flex: 1;
  min-width: 0;
  font-size: var(--qz-fs-sm);
  font-weight: 700;
  color: var(--qz-text-2);
  line-height: 1.5;
  word-break: keep-all;
  overflow-wrap: break-word;
}

.color-tool__dot {
  display: inline-block;
  width: 14px;
  height: 14px;
  border-radius: 3px;
  border: 1px solid var(--qz-border-strong);
}

.color-tool__section {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.color-tool__section-head {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  justify-content: space-between;
}

.color-tool__swatches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: var(--qz-s2);
}

.color-tool__swatches--small {
  grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
}

.color-tool__swatch {
  position: relative;
  height: 54px;
  border-radius: var(--qz-r-sm);
  overflow: hidden;
  border: 1px solid var(--qz-border-strong);
}

.color-tool__swatch-hit {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  border: none;
  cursor: pointer;
  background: transparent;
  padding: 0;
}

.color-tool__swatch-hex {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
  opacity: 0.9;
}

.color-tool__swatch-del {
  position: absolute;
  top: 2px;
  right: 4px;
  border: none;
  background: transparent;
  color: var(--qz-text-3);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.color-tool__swatch:hover .color-tool__swatch-del {
  opacity: 1;
}

.color-tool__shot {
  max-height: 68vh;
  overflow: auto;
  border-radius: var(--qz-r-sm);
  border: 1px solid var(--qz-border);
  background: var(--qz-bg);
}

.color-tool__shot-inner {
  position: relative;
  display: inline-block;
  min-width: 100%;
}

.color-tool__shot img {
  display: block;
  width: 100%;
  cursor: crosshair;
  user-select: none;
}

.color-tool__zoom {
  position: absolute;
  width: 81px;
  height: 81px;
  transform: translate(-50%, -50%);
  pointer-events: none;
  image-rendering: pixelated;
  border: 2px solid #ffffff;
  border-radius: 4px;
  box-shadow: 0 2px 10px rgb(0 0 0 / 45%);
}

.color-tool__shot-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
  margin-top: var(--qz-s2);
}

.color-tool__shot-info {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
}

.color-tool__shot-actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}
</style>
