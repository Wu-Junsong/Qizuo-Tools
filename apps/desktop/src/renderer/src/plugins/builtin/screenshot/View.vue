<script setup lang="ts">
import { computed, ref } from 'vue'
import { CopyOutline, ImageOutline, RefreshOutline, SaveOutline, NAlert, NButton, NEmpty, NIcon, NTag } from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'

const ctx = useToolContext()
const toast = useToastStore()

const capturing = ref(false)
const saving = ref(false)
const copying = ref(false)
const error = ref('')
/** 当前整屏快照（物理像素） */
const snapshot = ref<{ dataUrl: string; width: number; height: number } | null>(null)
/** 框选区域（显示坐标，px） */
const selection = ref<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
/** 拖拽中的实时预览 */
const dragging = ref<{ x1: number; y1: number; x2: number; y2: number } | null>(null)

const shotEl = ref<HTMLDivElement | null>(null)

const rect = computed(() => {
  const s = dragging.value ?? selection.value
  if (!s) return null
  return {
    left: Math.min(s.x1, s.x2),
    top: Math.min(s.y1, s.y2),
    width: Math.abs(s.x2 - s.x1),
    height: Math.abs(s.y2 - s.y1)
  }
})

/** 选中区域的真实像素尺寸（截图是物理像素，页面里被 CSS 缩放） */
const pixelRect = computed(() => {
  const s = dragging.value ?? selection.value
  const snap = snapshot.value
  if (!s || !snap || !shotEl.value) return null
  const img = shotEl.value.querySelector('img')
  if (!img) return null
  const scale = snap.width / (img.clientWidth || snap.width)
  return {
    width: Math.max(1, Math.round(Math.abs(s.x2 - s.x1) * scale)),
    height: Math.max(1, Math.round(Math.abs(s.y2 - s.y1) * scale))
  }
})

/** 开始截图：先隐藏本应用窗口再抓屏，画面里才是纯粹的桌面 */
async function startCapture(): Promise<void> {
  capturing.value = true
  error.value = ''
  try {
    const snap = await ctx.screenColor.snapshot({ hideWindows: true, hideDelayMs: 300 })
    snapshot.value = snap
    selection.value = null
    dragging.value = null
  } catch (err) {
    error.value = err instanceof Error ? err.message : '截屏失败'
  } finally {
    capturing.value = false
  }
}

function onDown(ev: MouseEvent): void {
  if (!shotEl.value) return
  const box = shotEl.value.getBoundingClientRect()
  const x = ev.clientX - box.left
  const y = ev.clientY - box.top
  dragging.value = { x1: x, y1: y, x2: x, y2: y }
  const move = (e: MouseEvent): void => {
    if (!dragging.value) return
    dragging.value = { ...dragging.value, x2: e.clientX - box.left, y2: e.clientY - box.top }
  }
  const up = (): void => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    const d = dragging.value
    dragging.value = null
    // 太小的框选视为误触，清空选择
    if (d && Math.abs(d.x2 - d.x1) > 4 && Math.abs(d.y2 - d.y1) > 4) {
      selection.value = d
    } else {
      selection.value = null
    }
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

function clearSelection(): void {
  selection.value = null
}

/** 把（框选或全屏）截图导出为 PNG dataURL */
async function toPngDataUrl(): Promise<string | null> {
  const snap = snapshot.value
  if (!snap) return null
  const img = new Image()
  await new Promise<void>((resolvePromise, reject) => {
    img.onload = () => resolvePromise()
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = snap.dataUrl
  })
  const s = selection.value
  const scaleX = img.naturalWidth / (img.clientWidth || img.naturalWidth)
  const scaleY = img.naturalHeight / (img.clientHeight || img.naturalHeight)
  const sx = s ? Math.round(Math.min(s.x1, s.x2) * scaleX) : 0
  const sy = s ? Math.round(Math.min(s.y1, s.y2) * scaleY) : 0
  const sw = s ? Math.max(1, Math.round(Math.abs(s.x2 - s.x1) * scaleX)) : img.naturalWidth
  const sh = s ? Math.max(1, Math.round(Math.abs(s.y2 - s.y1) * scaleY)) : img.naturalHeight
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const g = canvas.getContext('2d')
  if (!g) throw new Error('无法创建画布')
  g.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  return canvas.toDataURL('image/png')
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function timestamp(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function save(): Promise<void> {
  saving.value = true
  error.value = ''
  try {
    const dataUrl = await toPngDataUrl()
    if (!dataUrl) return
    const path = await ctx.file.saveFile({
      suggestedName: `截图-${timestamp()}.png`,
      data: dataUrlToBytes(dataUrl),
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    })
    if (path) toast.success(`已保存：${path}`)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败'
  } finally {
    saving.value = false
  }
}

async function copy(): Promise<void> {
  copying.value = true
  error.value = ''
  try {
    const dataUrl = await toPngDataUrl()
    if (!dataUrl) return
    await ctx.clipboard.writeImage(dataUrl)
    toast.success('已复制到剪贴板')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '复制失败'
  } finally {
    copying.value = false
  }
}
</script>

<template>
  <div class="shot-tool">
    <div class="shot-tool__actions">
      <n-button type="primary" :loading="capturing" @click="startCapture">
        <template #icon>
          <n-icon :size="15" :component="ImageOutline" />
        </template>
        {{ snapshot ? '重新截图' : '开始截图' }}
      </n-button>
      <span class="shot-tool__hint">截图时会先隐藏本应用窗口，在画面上拖拽框选区域</span>
    </div>

    <n-alert v-if="error" type="warning" :bordered="false" :title="error" />

    <template v-if="snapshot">
      <div ref="shotEl" class="shot-tool__stage" @mousedown.prevent="onDown">
        <img :src="snapshot.dataUrl" alt="屏幕截图" draggable="false" />
        <div
          v-if="rect"
          class="shot-tool__selection"
          :style="{
            left: `${rect.left}px`,
            top: `${rect.top}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`
          }"
        />
        <n-tag v-if="pixelRect" size="small" :bordered="false" class="shot-tool__size">
          {{ pixelRect.width }} × {{ pixelRect.height }} px
        </n-tag>
      </div>

      <div class="shot-tool__toolbar">
        <n-button size="small" secondary :disabled="!selection" @click="clearSelection">清除框选</n-button>
        <n-button size="small" secondary type="primary" :loading="saving" @click="save">
          <template #icon>
            <n-icon :size="14" :component="SaveOutline" />
          </template>
          {{ selection ? '保存所选区域' : '保存全屏' }}
        </n-button>
        <n-button size="small" secondary :loading="copying" @click="copy">
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
          {{ selection ? '复制所选区域' : '复制全屏' }}
        </n-button>
        <n-button size="small" quaternary @click="startCapture">
          <template #icon>
            <n-icon :size="14" :component="RefreshOutline" />
          </template>
          再截一张
        </n-button>
      </div>
    </template>

    <n-empty v-else-if="!capturing" description="点击「开始截图」抓取当前屏幕" class="shot-tool__empty" />
  </div>
</template>

<style scoped>
.shot-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.shot-tool__actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.shot-tool__hint {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
}

.shot-tool__stage {
  position: relative;
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface-2);
  overflow: hidden;
  cursor: crosshair;
  user-select: none;
  max-width: 100%;
}

.shot-tool__stage img {
  display: block;
  width: 100%;
  pointer-events: none;
}

/* 框选之外压暗：用超大 box-shadow 从选区向外铺一层半透明黑 */
.shot-tool__selection {
  position: absolute;
  border: 1px solid #4ea1ff;
  box-shadow: 0 0 0 100000px rgba(0, 0, 0, 0.45);
  pointer-events: none;
}

.shot-tool__size {
  position: absolute;
  right: 8px;
  bottom: 8px;
  font-family: var(--qz-mono);
}

.shot-tool__toolbar {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.shot-tool__empty {
  margin-top: var(--qz-s3);
}
</style>
