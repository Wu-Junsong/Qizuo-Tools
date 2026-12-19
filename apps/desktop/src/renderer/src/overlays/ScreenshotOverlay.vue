<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CheckmarkOutline, CloseOutline, NButton, NIcon, NTag } from '@qizuo/ui'

/**
 * 截图覆盖层（每块显示器一个全屏窗口）。
 *
 * 背景是宿主刚抓的本屏画面，视觉上等于「屏幕直接变灰」；
 * 框选 / 拖动框 / 确认、取消都在这里完成，结果经 OVERLAY_DONE 交回主进程。
 */

const stageEl = ref<HTMLElement | null>(null)
const imgEl = ref<HTMLImageElement | null>(null)
const dataUrl = ref('')
const rect = ref<{ left: number; top: number; width: number; height: number } | null>(null)
const drag = ref<null | { mode: 'new' | 'move'; anchorX: number; anchorY: number }>(null)
const submitting = ref(false)

const hasRect = computed(() => rect.value !== null && rect.value.width > 0)

/** 浮动按钮条位置：框选框右下方外侧，贴底时移到框内上方，贴右时右对齐不超过边界 */
const toolbarPos = computed(() => {
  const r = rect.value
  const stage = stageEl.value
  if (!r || !stage) return null
  const BAR_W = 168
  const below = r.top + r.height + 10
  const top = below + 40 > stage.clientHeight ? Math.max(0, r.top - 44) : below
  const left = Math.min(Math.max(0, r.left + r.width - BAR_W), Math.max(0, stage.clientWidth - BAR_W - 8))
  return { top: `${top}px`, left: `${left}px` }
})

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

/** 确认（√）：裁剪框选区域并把 dataURL 交回主进程 */
async function confirm(): Promise<void> {
  const img = imgEl.value
  const r = rect.value
  if (!img || !r || r.width < 1 || r.height < 1) return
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

/** 框外按下拖新框；框内按下拖动整框 */
function onStageDown(ev: MouseEvent): void {
  if (!stageEl.value || !dataUrl.value) return
  ev.preventDefault()
  const p = stagePoint(ev)
  const r = rect.value
  const insideRect = r !== null && p.x >= r.left && p.x <= r.left + r.width && p.y >= r.top && p.y <= r.top + r.height

  if (insideRect && r) {
    drag.value = { mode: 'move', anchorX: p.x - r.left, anchorY: p.y - r.top }
  } else {
    rect.value = null
    drag.value = { mode: 'new', anchorX: p.x, anchorY: p.y }
  }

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
    } else {
      rect.value = clampRect({
        left: q.x - d.anchorX,
        top: q.y - d.anchorY,
        width: rect.value?.width ?? 0,
        height: rect.value?.height ?? 0
      })
    }
  }
  const up = (): void => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    drag.value = null
    const cur = rect.value
    if (!cur || cur.width < 6 || cur.height < 6) rect.value = null
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Escape') cancel()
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
    <img ref="imgEl" :src="dataUrl" class="ov__img" alt="" draggable="false" />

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

    <div v-if="hasRect && toolbarPos" class="ov__toolbar" :style="toolbarPos" @mousedown.stop>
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

.ov__toolbar {
  position: absolute;
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  padding: 6px 10px;
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
  z-index: 2;
}
</style>
