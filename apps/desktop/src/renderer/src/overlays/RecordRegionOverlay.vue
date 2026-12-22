<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CheckmarkOutline, CloseOutline, NButton, NIcon, NTag } from '@qizuo/ui'
import type { RecordRegionRect } from '@qizuo/plugin-sdk'

/**
 * 录制区域选择覆盖层（铺满显示器，背景为发起时的桌面快照）。
 *
 * 视觉与截图框选一致：快照当背景 + 暗化，选区挖洞透出清晰画面，
 * 选区有粗边框 + 四角手柄 + 蚂蚁线 + 实时尺寸标签——不依赖窗口透明，
 * 任何机器上选区都清晰可见。
 * 确认后把 { rect（CSS 像素，相对显示器原点）, 覆盖层内容尺寸 } 经
 * RECORD_REGION_DONE 交回主进程，物理像素换算由插件 View 按视频流实际分辨率完成。
 */

const stageEl = ref<HTMLElement | null>(null)
/** 桌面快照（OVERLAY_GET 取会话内容），加载失败时退化为纯暗化背景 */
const shot = ref('')
const rect = ref<RecordRegionRect | null>(null)
const drag = ref<null | { anchorX: number; anchorY: number }>(null)
const submitting = ref(false)

const hasRect = computed(() => rect.value !== null && rect.value.width >= 1 && rect.value.height >= 1)

/** 浮动按钮条位置：框右下方外侧，贴底时移到框内上方，贴右时右对齐 */
const toolbarPos = computed(() => {
  const r = rect.value
  const stage = stageEl.value
  if (!r || !stage) return null
  const BAR_W = 170
  const below = r.top + r.height + 10
  const top = below + 40 > stage.clientHeight ? Math.max(0, r.top - 48) : below
  const left = Math.min(Math.max(0, r.left + r.width - BAR_W), Math.max(0, stage.clientWidth - BAR_W - 8))
  return { top: `${top}px`, left: `${left}px` }
})

/** 选区四角手柄位置 */
const handles = computed(() => {
  const r = rect.value
  if (!r) return []
  const pts: Array<{ x: number; y: number }> = [
    { x: r.left, y: r.top },
    { x: r.left + r.width, y: r.top },
    { x: r.left, y: r.top + r.height },
    { x: r.left + r.width, y: r.top + r.height }
  ]
  return pts.map((p) => ({ left: `${p.x - 5}px`, top: `${p.y - 5}px` }))
})

async function submit(payload: { cancelled: boolean; rect?: RecordRegionRect }): Promise<void> {
  if (submitting.value) return
  submitting.value = true
  try {
    const stage = stageEl.value
    await window.qizuo?.record.regionDone({
      ...payload,
      clientWidth: stage?.clientWidth ?? 0,
      clientHeight: stage?.clientHeight ?? 0
    })
  } finally {
    // 主进程收到结果后会关闭覆盖窗；这里兜底防卡死
    submitting.value = false
  }
}

function cancel(): void {
  void submit({ cancelled: true })
}

async function confirm(): Promise<void> {
  const r = rect.value
  if (!r || r.width < 1 || r.height < 1) return
  await submit({ cancelled: false, rect: { ...r } })
}

function stagePoint(ev: MouseEvent): { x: number; y: number } {
  const box = stageEl.value!.getBoundingClientRect()
  return { x: ev.clientX - box.left, y: ev.clientY - box.top }
}

function onStageDown(ev: MouseEvent): void {
  if (!stageEl.value) return
  ev.preventDefault()
  const p = stagePoint(ev)
  drag.value = { anchorX: p.x, anchorY: p.y }
  rect.value = null

  const move = (e: MouseEvent): void => {
    const d = drag.value
    const stage = stageEl.value
    if (!d || !stage) return
    const q = stagePoint(e)
    const width = Math.abs(q.x - d.anchorX)
    const height = Math.abs(q.y - d.anchorY)
    if (width < 1 || height < 1) {
      rect.value = null
      return
    }
    rect.value = {
      left: Math.min(Math.max(0, Math.min(d.anchorX, q.x)), stage.clientWidth - 1),
      top: Math.min(Math.max(0, Math.min(d.anchorY, q.y)), stage.clientHeight - 1),
      width: Math.max(1, Math.min(width, stage.clientWidth)),
      height: Math.max(1, Math.min(height, stage.clientHeight))
    }
  }
  const up = (): void => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    drag.value = null
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Escape') cancel()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  // 取会话内容：桌面快照背景（与截图覆盖层共用 OVERLAY_GET 通道，按窗口归属区分）
  void window.qizuo
    ?.overlay.get()
    .then((res) => {
      if (res?.code === 'OK' && res.data?.dataUrl) shot.value = res.data.dataUrl
    })
    .catch(() => undefined)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div ref="stageEl" class="rr" @mousedown="onStageDown">
    <img v-if="shot" :src="shot" class="rr__shot" alt="" draggable="false" />
    <div class="rr__dim" />

    <p v-if="!hasRect" class="rr__hint" @mousedown.stop>按住鼠标左键拖拽，框选要录制的屏幕区域；Esc 取消</p>

    <template v-if="hasRect && rect">
      <div
        class="rr__rect"
        :style="{
          left: `${rect.left}px`,
          top: `${rect.top}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`
        }"
      />
      <!-- 手柄是舞台的直接子元素：坐标与选区框同一坐标系（相对舞台原点），居中压在四角上 -->
      <span v-for="(h, i) in handles" :key="i" class="rr__handle" :style="h" />
      <n-tag
        v-if="rect.width >= 90 && rect.height >= 30"
        size="small"
        :bordered="false"
        class="rr__size"
        :style="{ left: `${rect.left + 4}px`, top: `${Math.max(0, rect.top - 30)}px` }"
      >
        {{ Math.round(rect.width) }} × {{ Math.round(rect.height) }}
      </n-tag>
    </template>

    <div v-if="hasRect && toolbarPos" class="rr__toolbar" :style="toolbarPos" @mousedown.stop>
      <n-button size="small" type="primary" :loading="submitting" @click="confirm">
        <template #icon>
          <n-icon :size="14" :component="CheckmarkOutline" />
        </template>
        开始录制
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
.rr {
  position: fixed;
  inset: 0;
  overflow: hidden;
  cursor: crosshair;
  user-select: none;
  background: #000;
}

/* 桌面快照铺满窗口：视觉上就是「当前屏幕」，选区必然对位 */
.rr__shot {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: fill;
  pointer-events: none;
}

/* 整屏暗化；选区矩形用巨型阴影把框外压得更暗，框内保持只有一层暗化 */
.rr__dim {
  position: absolute;
  inset: 0;
  background: rgb(0 0 0 / 35%);
  pointer-events: none;
}

.rr__hint {
  position: absolute;
  left: 50%;
  top: 40%;
  transform: translateX(-50%);
  padding: 8px 18px;
  border-radius: var(--qz-r-md);
  background: rgb(0 0 0 / 65%);
  color: #fff;
  font-size: var(--qz-fs-sm);
  pointer-events: none;
}

.rr__rect {
  position: absolute;
  /* 框外再压暗一层（叠在 .rr__dim 上），框内只暗化一次 → 选区「亮」出来 */
  box-shadow: 0 0 0 100000px rgb(0 0 0 / 30%);
  border: 2px solid #4ea1ff;
  pointer-events: none;
  /* 蚂蚁线：虚线描边缓慢流动，一眼锁定选区 */
  outline: 1px dashed rgb(255 255 255 / 85%);
  outline-offset: -6px;
  animation: rr-ants 0.8s linear infinite;
}

@keyframes rr-ants {
  to {
    outline-offset: -14px;
  }
}

.rr__handle {
  position: absolute;
  width: 10px;
  height: 10px;
  border: 2px solid #fff;
  border-radius: 2px;
  background: #4ea1ff;
}

.rr__size {
  position: absolute;
  font-family: var(--qz-mono);
  pointer-events: none;
}

.rr__toolbar {
  position: absolute;
  display: flex;
  align-items: center;
  gap: var(--qz-s1);
  padding: 6px 10px;
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  box-shadow: 0 4px 16px rgb(0 0 0 / 35%);
}
</style>
