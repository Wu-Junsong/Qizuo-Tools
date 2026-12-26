<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { PermissionDialogPayload } from '@qizuo/plugin-sdk'
import { NButton, NIcon, WarningOutline } from '@qizuo/ui'

/**
 * 权限确认弹窗（独立小窗口，加载于 /overlay/permission）。
 *
 * 窗口由主进程 WindowManager 创建（无边框、透明底、模态挂到主窗口），
 * 渲染层只负责展示与决策回传：onMounted 经 PERMISSION_GET 取载荷展示；
 * 「允许 / 拒绝」经 PERMISSION_ANSWER 交回主进程闭环。
 * 关窗 / Alt+F4 / 载荷缺失（竞态）一律按「拒绝」兜底，绝不默认允许。
 */

const payload = ref<PermissionDialogPayload | null>(null)
/** 「允许」按钮实例：默认焦点给允许，回车即允许 */
const allowBtn = ref<{ $el?: HTMLElement } | null>(null)
/** 内容容器实例：内容渲染完成后量高度上报，主进程把窗口收紧到内容大小 */
const innerEl = ref<HTMLElement | null>(null)
/** 防重复提交：Enter 全局快捷键与焦点按钮 click 可能双触发 */
const answered = ref(false)

async function answer(decision: 'allow' | 'deny'): Promise<void> {
  if (answered.value) return
  answered.value = true
  try {
    await window.qizuo?.permission.answer(decision)
  } catch {
    // 主进程收到决策后会立即销毁本窗口，回复可能被中断——忽略即可
  }
}

const allow = (): void => void answer('allow')
const deny = (): void => void answer('deny')

// 手动拖拽：透明窗体上 -webkit-app-region 失效，标题栏按下后把位移增量发给主进程移动窗口。
// rAF 节流：一帧最多发一次，避免高频 IPC 挤占主进程
let lastX = 0
let lastY = 0
let moveScheduled = false
let pending: { dx: number; dy: number } | null = null

function flushMove(): void {
  moveScheduled = false
  if (!pending) return
  const { dx, dy } = pending
  pending = null
  void window.qizuo?.permission.move(dx, dy)
}

function onHeadDown(ev: MouseEvent): void {
  if (ev.button !== 0) return
  lastX = ev.screenX
  lastY = ev.screenY
  const move = (e: MouseEvent): void => {
    const dx = e.screenX - lastX
    const dy = e.screenY - lastY
    lastX = e.screenX
    lastY = e.screenY
    if (dx === 0 && dy === 0) return
    if (pending) {
      pending.dx += dx
      pending.dy += dy
    } else {
      pending = { dx, dy }
    }
    if (!moveScheduled) {
      moveScheduled = true
      requestAnimationFrame(flushMove)
    }
  }
  const up = (): void => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    flushMove()
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

function onKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Escape') {
    ev.preventDefault()
    deny()
  } else if (ev.key === 'Enter') {
    ev.preventDefault()
    allow()
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  const res = await window.qizuo?.permission.get()
  if (!res || res.code !== 'OK' || !res.data) {
    // 会话已结束（竞态）：按拒绝兜底，请求主进程关掉自己
    deny()
    return
  }
  payload.value = res.data
  // 默认焦点给「允许」按钮：视觉上明确回车 = 允许
  await nextTick()
  allowBtn.value?.$el?.focus()
  // 内容自适应高度：量内容容器实际高度让主进程收紧窗口（内容直接占满窗体）
  const h = innerEl.value?.offsetHeight
  if (h) void window.qizuo?.permission.resize(h)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <!-- 弹窗即窗口：内容直接占满，无边框无阴影无留白 -->
  <div class="ov" role="alertdialog" aria-modal="true">
    <div ref="innerEl" class="ov__inner">
      <div class="ov__head" @mousedown="onHeadDown">
        <n-icon class="ov__icon" :size="18" :component="WarningOutline" />
        <span class="ov__title">{{ payload?.title ?? '权限确认' }}</span>
      </div>
      <p class="ov__message">{{ payload?.message ?? '' }}</p>
      <p v-if="payload?.detail" class="ov__detail">{{ payload.detail }}</p>
      <div class="ov__actions">
        <n-button :disabled="answered" quaternary @click="deny">
          {{ payload?.denyLabel ?? '拒绝' }}
        </n-button>
        <n-button ref="allowBtn" :disabled="answered" type="primary" @click="allow">
          {{ payload?.allowLabel ?? '允许' }}
        </n-button>
      </div>
    </div>
  </div>
</template>

<style>
/* 权限小窗口使用透明窗体：html/body/#app 全链路透明（只覆盖 base.css 的底色），
   本组件只在 /overlay/permission 路由（独立权限小窗口）加载，不影响主窗口样式。 */
html,
body,
#app {
  background: transparent;
}
</style>

<style scoped>
/* 弹窗即窗口：内容区直接铺满整个窗体，由 .ov__inner 撑起内容高度供主进程收紧窗口 */
.ov {
  position: fixed;
  inset: 0;
  user-select: none;
  background: transparent;
}

.ov__inner {
  display: flex;
  flex-direction: column;
  padding: var(--qz-s5);
  /* 表面色混入少量主题色：浅色主题＝浅蓝白、深色主题＝深蓝灰，
     与主窗口区分的同时随主题切换，保证文字（主题文字色）始终有对比度。
     历史坑：这里曾写死浅蓝 #d9e5f5，深色主题下白字压浅蓝底完全看不清。 */
  background: color-mix(in srgb, var(--qz-primary) 8%, var(--qz-surface));
  border: 1px solid color-mix(in srgb, var(--qz-primary) 22%, var(--qz-border-strong));
}

.ov__head {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  /* 透明窗体上 -webkit-app-region 拖拽失效（Windows），改由脚本手动移动（onHeadDown） */
  cursor: move;
}

.ov__icon {
  color: var(--qz-warning);
}

.ov__title {
  color: var(--qz-text-2);
  font-size: var(--qz-fs-sm);
  letter-spacing: 0.02em;
}

.ov__message {
  margin-top: var(--qz-s4);
  color: var(--qz-text);
  font-size: var(--qz-fs-lg);
  font-weight: 600;
  line-height: 1.5;
  word-break: break-word;
}

.ov__detail {
  margin-top: var(--qz-s2);
  overflow-y: auto;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
  line-height: 1.6;
  word-break: break-word;
}

.ov__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--qz-s2);
  margin-top: auto;
  padding-top: var(--qz-s4);
}
</style>
