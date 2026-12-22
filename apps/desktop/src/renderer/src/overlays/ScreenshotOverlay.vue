<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Component } from 'vue'
import {
  ArrowForwardOutline,
  CheckmarkOutline,
  CloseOutline,
  ColorFillOutline,
  EllipseOutline,
  GridOutline,
  NButton,
  NIcon,
  NTag,
  PencilOutline,
  RemoveOutline,
  SquareOutline,
  TextOutline
} from '@qizuo/ui'
import {
  ANNO_COLORS,
  ANNO_FONT_SIZES,
  ANNO_SIZES,
  drawElements,
  buildPixelCanvas,
  hitTest,
  textBounds,
  type AnnoElement,
  type OverlayTool
} from './annotate'

/**
 * 截图覆盖层（每块显示器一个全屏窗口）。
 *
 * 背景是宿主刚抓的本屏画面，视觉上等于「屏幕直接变灰」；
 * 框选后可在框内标注（矩形/椭圆/线条/箭头/铅笔/马克笔/文字/马赛克/橡皮擦，
 * 支持撤销重做与颜色线宽切换），确认时把标注合成为最终图，经 OVERLAY_DONE 交回主进程。
 */

const stageEl = ref<HTMLElement | null>(null)
const imgEl = ref<HTMLImageElement | null>(null)
const annoEl = ref<HTMLCanvasElement | null>(null)
const dataUrl = ref('')
const rect = ref<{ left: number; top: number; width: number; height: number } | null>(null)
const drag = ref<null | { mode: 'new' | 'move' | 'draw' | 'erase'; anchorX: number; anchorY: number }>(null)
const submitting = ref(false)

// ─── 标注状态 ───────────────────────────────────────────────
const tool = ref<OverlayTool | null>(null)
const color = ref<string>(ANNO_COLORS[0] ?? '#ff4d4f')
const sizeIdx = ref(0)
const elements = ref<AnnoElement[]>([])
const undoStack = ref<AnnoElement[][]>([])
const redoStack = ref<AnnoElement[][]>([])
const draft = ref<AnnoElement | null>(null)
const textEdit = ref<null | { x: number; y: number; value: string }>(null)
const pixelCanvas = ref<HTMLCanvasElement | null>(null)
let idSeed = 1

const hasRect = computed(() => rect.value !== null && rect.value.width > 0)
const canUndo = computed(() => undoStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)

const TOOLS: Array<{ key: OverlayTool; icon: Component; title: string }> = [
  { key: 'rect', icon: SquareOutline, title: '矩形' },
  { key: 'ellipse', icon: EllipseOutline, title: '椭圆' },
  { key: 'line', icon: RemoveOutline, title: '线条' },
  { key: 'arrow', icon: ArrowForwardOutline, title: '箭头' },
  { key: 'pencil', icon: PencilOutline, title: '画笔' },
  { key: 'marker', icon: ColorFillOutline, title: '马克笔' },
  { key: 'text', icon: TextOutline, title: '文字' },
  { key: 'mosaic', icon: GridOutline, title: '马赛克' }
]

/** 浮动按钮条位置：框选框右下方外侧，贴底时移到框内上方，贴右时右对齐不超过边界 */
const toolbarPos = computed(() => {
  const r = rect.value
  const stage = stageEl.value
  if (!r || !stage) return null
  const BAR_W = 680
  const below = r.top + r.height + 10
  const top = below + 40 > stage.clientHeight ? Math.max(0, r.top - 48) : below
  const left = Math.min(Math.max(0, r.left + r.width - BAR_W), Math.max(0, stage.clientWidth - BAR_W - 8))
  return { top: `${top}px`, left: `${left}px` }
})

// ─── 绘制 ──────────────────────────────────────────────────
function redraw(): void {
  const stage = stageEl.value
  const canvas = annoEl.value
  if (!stage || !canvas) return
  const dpr = window.devicePixelRatio || 1
  const w = stage.clientWidth
  const h = stage.clientHeight
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const g = canvas.getContext('2d')
  if (!g) return
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, w, h)
  const r = rect.value
  const els = draft.value ? [...elements.value, draft.value] : elements.value
  if (!r || els.length === 0) return
  drawElements(
    g,
    els,
    { canvas: pixelCanvas.value, dx: 0, dy: 0, dw: w, dh: h },
    { x: r.left, y: r.top, w: r.width, h: r.height }
  )
}

function onImgLoad(): void {
  const img = imgEl.value
  if (img) pixelCanvas.value = buildPixelCanvas(img)
  redraw()
}

watch([elements, draft, rect, tool], () => void redraw(), { deep: true })

// ─── 撤销 / 重做 ───────────────────────────────────────────
function clone(els: AnnoElement[]): AnnoElement[] {
  return els.map((e) => ({ ...e, points: e.points?.map((p) => ({ ...p })) }))
}

function pushHistory(): void {
  undoStack.value.push(clone(elements.value))
  if (undoStack.value.length > 60) undoStack.value.shift()
  redoStack.value = []
}

function undo(): void {
  const prev = undoStack.value.pop()
  if (!prev) return
  redoStack.value.push(clone(elements.value))
  elements.value = prev
}

function redo(): void {
  const next = redoStack.value.pop()
  if (!next) return
  undoStack.value.push(clone(elements.value))
  elements.value = next
}

function clearAnno(): void {
  elements.value = []
  undoStack.value = []
  redoStack.value = []
  draft.value = null
}

function commitText(): void {
  const edit = textEdit.value
  if (!edit || !edit.value.trim() || !rect.value) {
    textEdit.value = null
    return
  }
  pushHistory()
  const el: AnnoElement = {
    id: idSeed++,
    tool: 'text',
    color: color.value,
    size: ANNO_SIZES[sizeIdx.value] ?? 2,
    x: edit.x,
    y: edit.y,
    text: edit.value.replace(/\s+$/, ''),
    fontSize: ANNO_FONT_SIZES[sizeIdx.value] ?? 14
  }
  Object.assign(el, textBounds(el))
  elements.value = [...elements.value, el]
  textEdit.value = null
}

// ─── 交互 ──────────────────────────────────────────────────
async function submit(payload: { cancelled: boolean; dataUrl?: string }): Promise<void> {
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

/** 确认（√）：裁剪框选区域 + 合成标注，把 dataURL 交回主进程 */
async function confirm(): Promise<void> {
  const img = imgEl.value
  const r = rect.value
  if (!img || !r || r.width < 1 || r.height < 1) return
  commitText()
  const scaleX = img.naturalWidth / img.clientWidth
  const scaleY = img.naturalHeight / img.clientHeight
  const sx = Math.max(0, Math.round(r.left * scaleX))
  const sy = Math.max(0, Math.round(r.top * scaleY))
  const sw = Math.max(1, Math.round(r.width * scaleX))
  const sh = Math.max(1, Math.round(r.height * scaleY))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const g = canvas.getContext('2d')
  if (!g) return
  g.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  if (elements.value.length > 0) {
    // 标注坐标是覆盖层 CSS 像素：缩放到物理像素并平移到裁剪原点后复用同一份绘制逻辑
    g.save()
    g.scale(scaleX, scaleY)
    g.translate(-r.left, -r.top)
    drawElements(g, elements.value, {
      canvas: pixelCanvas.value,
      dx: 0,
      dy: 0,
      dw: img.clientWidth,
      dh: img.clientHeight
    })
    g.restore()
  }
  await submit({ cancelled: false, dataUrl: canvas.toDataURL('image/png') })
}

function stagePoint(ev: MouseEvent): { x: number; y: number } {
  const box = stageEl.value!.getBoundingClientRect()
  return { x: ev.clientX - box.left, y: ev.clientY - box.top }
}

function clampRect(r: { left: number; top: number; width: number; height: number }): typeof r {
  const stage = stageEl.value
  if (!stage) return r
  const maxLeft = Math.max(0, stage.clientWidth - r.width)
  const maxTop = Math.max(0, stage.clientHeight - r.height)
  return {
    ...r,
    left: Math.min(Math.max(0, r.left), maxLeft),
    top: Math.min(Math.max(0, r.top), maxTop)
  }
}

function insideRect(p: { x: number; y: number }): boolean {
  const r = rect.value
  return r !== null && p.x >= r.left && p.x <= r.left + r.width && p.y >= r.top && p.y <= r.top + r.height
}

/** 橡皮擦：删除命中点所在的最上层元素（每删一个元素算一步撤销） */
function eraseAt(p: { x: number; y: number }): void {
  const els = elements.value
  for (let i = els.length - 1; i >= 0; i--) {
    const el = els[i]
    if (el && hitTest(el, p.x, p.y, 6)) {
      pushHistory()
      elements.value = els.filter((e) => e.id !== el.id)
      return
    }
  }
}

/** 框外按下拖新框；框内按当前模式处理（移动 / 绘制 / 文字 / 橡皮擦） */
function onStageDown(ev: MouseEvent): void {
  if (!stageEl.value || !dataUrl.value) return
  ev.preventDefault()
  if (textEdit.value) commitText()
  const p = stagePoint(ev)

  // 文字：点击落输入框，无需拖拽跟踪
  if (tool.value === 'text' && insideRect(p)) {
    textEdit.value = { x: p.x, y: p.y, value: '' }
    void nextTick(() => {
      const ta = document.querySelector('.ov__textarea') as HTMLTextAreaElement | null
      ta?.focus()
    })
    return
  }

  if (tool.value !== null && insideRect(p)) {
    if (tool.value === 'eraser') {
      eraseAt(p)
      drag.value = { mode: 'erase', anchorX: p.x, anchorY: p.y }
    } else {
      // 图形/画笔：以按下点为起点开始草稿
      const base: AnnoElement = {
        id: idSeed++,
        tool: tool.value,
        color: color.value,
        size: ANNO_SIZES[sizeIdx.value] ?? 2
      }
      if (tool.value === 'rect' || tool.value === 'ellipse') {
        draft.value = { ...base, x: p.x, y: p.y, w: 0, h: 0 }
      } else {
        draft.value = { ...base, points: [{ x: p.x, y: p.y }] }
      }
      drag.value = { mode: 'draw', anchorX: p.x, anchorY: p.y }
    }
  } else {
    // 未选工具 / 点在框外：框内无标注时可移动整框，否则拖新框（并清掉旧标注）
    const r = rect.value
    if (r && tool.value === null && elements.value.length === 0 && insideRect(p)) {
      drag.value = { mode: 'move', anchorX: p.x - r.left, anchorY: p.y - r.top }
    } else {
      rect.value = null
      clearAnno()
      drag.value = { mode: 'new', anchorX: p.x, anchorY: p.y }
    }
  }

  // 所有拖拽模式统一在这里挂 mousemove/mouseup（文字工具除外）
  const move = (e: MouseEvent): void => {
    const d = drag.value
    if (!d || !stageEl.value) return
    const q = stagePoint(e)
    if (d.mode === 'new') {
      rect.value = clampRect({
        left: Math.min(d.anchorX, q.x),
        top: Math.min(d.anchorY, q.y),
        width: Math.abs(q.x - d.anchorX),
        height: Math.abs(q.y - d.anchorY)
      })
    } else if (d.mode === 'move') {
      rect.value = clampRect({
        left: q.x - d.anchorX,
        top: q.y - d.anchorY,
        width: rect.value?.width ?? 0,
        height: rect.value?.height ?? 0
      })
    } else if (d.mode === 'erase') {
      eraseAt(q)
    } else if (d.mode === 'draw') {
      const el = draft.value
      if (!el) return
      const cp = clampPointToRect(q)
      if (el.tool === 'rect' || el.tool === 'ellipse') {
        draft.value = {
          ...el,
          x: Math.min(d.anchorX, cp.x),
          y: Math.min(d.anchorY, cp.y),
          w: Math.abs(cp.x - d.anchorX),
          h: Math.abs(cp.y - d.anchorY)
        }
      } else if (el.tool === 'line' || el.tool === 'arrow') {
        // 直线/箭头：固定起点两点连线，不跟随轨迹（画出来必须是直的）
        draft.value = { ...el, points: [{ x: d.anchorX, y: d.anchorY }, { x: cp.x, y: cp.y }] }
      } else {
        // pencil / marker / mosaic：自由手绘轨迹
        const points = el.points ?? [{ x: d.anchorX, y: d.anchorY }]
        const last = points[points.length - 1]
        // 采点间距过滤，避免轨迹点爆炸
        if (!last || Math.hypot(cp.x - last.x, cp.y - last.y) >= 2) {
          draft.value = { ...el, points: [...points, { x: cp.x, y: cp.y }] }
        }
      }
    }
  }
  const up = (): void => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    const d = drag.value
    drag.value = null
    if (d?.mode === 'draw') {
      const el = draft.value
      draft.value = null
      if (!el) return
      // 马赛克单击也算有效标注（打一个码点）；其余线类至少两个点、图形要有面积
      const valid =
        el.tool === 'mosaic'
          ? (el.points?.length ?? 0) >= 1
          : el.tool === 'rect' || el.tool === 'ellipse'
            ? (el.w ?? 0) >= 6 && (el.h ?? 0) >= 6
            : (el.points?.length ?? 0) >= 2
      if (valid) {
        pushHistory()
        elements.value = [...elements.value, el]
      }
    }
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

function clampPointToRect(p: { x: number; y: number }): { x: number; y: number } {
  const r = rect.value
  if (!r) return p
  return {
    x: Math.min(Math.max(r.left, p.x), r.left + r.width),
    y: Math.min(Math.max(r.top, p.y), r.top + r.height)
  }
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Escape') {
    if (textEdit.value) {
      textEdit.value = null
      return
    }
    if (tool.value) {
      tool.value = null
      return
    }
    cancel()
    return
  }
  // Ctrl+Z / Ctrl+Y（含 Shift 反向）
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
    ev.preventDefault()
    if (ev.shiftKey) redo()
    else undo()
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
    ev.preventDefault()
    redo()
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  const res = await window.qizuo?.overlay.get()
  if (!res || res.code !== 'OK' || !res.data) {
    // 会话已结束（竞态）：请求主进程关掉自己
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
  <div ref="stageEl" class="ov" @mousedown="onStageDown">
    <img ref="imgEl" :src="dataUrl" class="ov__img" alt="" draggable="false" @load="onImgLoad" />
    <canvas ref="annoEl" class="ov__anno"></canvas>

    <div v-if="!hasRect" class="ov__dim" />
    <div
      v-if="hasRect && rect"
      class="ov__rect"
      :style="{
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`
      }"
    >
      <n-tag
        v-if="rect.width >= 90 && rect.height >= 30"
        size="small"
        :bordered="false"
        class="ov__size"
      >
        {{ Math.round(rect.width) }} × {{ Math.round(rect.height) }} px
      </n-tag>
    </div>

    <textarea
      v-if="textEdit"
      v-model="textEdit.value"
      class="ov__textarea"
      :style="{
        left: `${textEdit.x}px`,
        top: `${textEdit.y}px`,
        color,
        fontSize: `${ANNO_FONT_SIZES[sizeIdx]}px`,
        caretColor: color
      }"
      rows="1"
      spellcheck="false"
      @mousedown.stop
      @keydown.enter.exact.prevent="commitText"
    ></textarea>

    <div v-if="hasRect && toolbarPos" class="ov__toolbar" :style="toolbarPos" @mousedown.stop>
      <button
        v-for="t in TOOLS"
        :key="t.key"
        class="ov__tbtn"
        :class="{ 'ov__tbtn--on': tool === t.key }"
        :title="t.title"
        type="button"
        @click="tool = tool === t.key ? null : t.key"
      >
        <n-icon :size="16" :component="t.icon" />
      </button>

      <button
        class="ov__tbtn"
        :class="{ 'ov__tbtn--on': tool === 'eraser' }"
        title="橡皮擦"
        type="button"
        @click="tool = tool === 'eraser' ? null : 'eraser'"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 20h16" />
          <path d="M6 15 14 7l5 5-8 8H8z" />
        </svg>
      </button>

      <span class="ov__sep" />

      <button class="ov__tbtn" :disabled="!canUndo" title="撤销 (Ctrl+Z)" type="button" @click="undo">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
        </svg>
      </button>
      <button class="ov__tbtn" :disabled="!canRedo" title="重做 (Ctrl+Y)" type="button" @click="redo">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H10a6 6 0 0 0 0 12h3" />
        </svg>
      </button>

      <span class="ov__sep" />

      <span
        v-for="c in ANNO_COLORS"
        :key="c"
        class="ov__color"
        :class="{ 'ov__color--on': color === c }"
        :style="{ background: c }"
        @click="color = c"
      />

      <span class="ov__sep" />

      <button
        v-for="(s, i) in ANNO_SIZES"
        :key="s"
        class="ov__tbtn"
        :class="{ 'ov__tbtn--on': sizeIdx === i }"
        :title="['细', '中', '粗'][i]"
        type="button"
        @click="sizeIdx = i"
      >
        <span class="ov__dot" :style="{ width: `${4 + i * 3}px`, height: `${4 + i * 3}px` }" />
      </button>

      <span class="ov__sep" />

      <n-button size="small" type="primary" :loading="submitting" @click="confirm">
        <template #icon>
          <n-icon :size="14" :component="CheckmarkOutline" />
        </template>
        确定
      </n-button>
      <n-button size="small" quaternary @click="cancel">
        <template #icon>
          <n-icon :size="14" :component="CloseOutline" />
        </template>
        取消
      </n-button>
    </div>
  </div>
</template>

<style scoped>
.ov {
  position: fixed;
  inset: 0;
  overflow: hidden;
  cursor: crosshair;
  user-select: none;
  background: #000;
}

.ov__img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.ov__anno {
  position: absolute;
  inset: 0;
  /* 画布是替换元素，inset:0 不会自动拉伸，必须显式给满容器尺寸，
     否则按像素属性铺开（= 显示尺寸 × DPR），标注整体放大偏移 */
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.ov__dim {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  pointer-events: none;
}

.ov__rect {
  position: absolute;
  border: 1px solid #4ea1ff;
  box-shadow: 0 0 0 100000px rgba(0, 0, 0, 0.45);
  cursor: move;
}

.ov__size {
  position: absolute;
  left: 4px;
  top: 4px;
  font-family: var(--qz-mono);
}

.ov__textarea {
  position: absolute;
  z-index: 3;
  min-width: 96px;
  min-height: 24px;
  padding: 2px 4px;
  background: rgb(0 0 0 / 35%);
  border: 1px dashed currentcolor;
  border-radius: 4px;
  font-weight: 600;
  font-family: sans-serif;
  line-height: 1.3;
  outline: none;
  resize: none;
  overflow: hidden;
}

.ov__toolbar {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
  z-index: 2;
}

.ov__tbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--qz-text);
  cursor: pointer;
}

.ov__tbtn:hover:not(:disabled) {
  background: rgb(0 100 255 / 10%);
}

.ov__tbtn--on {
  background: rgb(0 100 255 / 18%);
  color: var(--qz-primary, #1677ff);
}

.ov__tbtn:disabled {
  opacity: 0.35;
  cursor: default;
}

.ov__dot {
  display: block;
  border-radius: 999px;
  background: currentcolor;
}

.ov__sep {
  width: 1px;
  height: 18px;
  margin: 0 2px;
  background: var(--qz-border);
}

.ov__color {
  width: 16px;
  height: 16px;
  margin: 0 1px;
  border: 1px solid rgb(255 255 255 / 60%);
  border-radius: 999px;
  cursor: pointer;
  transition: transform 0.1s ease;
}

.ov__color:hover {
  transform: scale(1.15);
}

.ov__color--on {
  box-shadow:
    0 0 0 2px var(--qz-surface),
    0 0 0 3.5px var(--qz-primary, #1677ff);
}
</style>
