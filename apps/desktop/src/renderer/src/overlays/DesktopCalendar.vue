<script setup lang="ts">
import { computed } from 'vue'
import CalendarBoard from '@/plugins/builtin/desktop-calendar/CalendarBoard.vue'
import { cardOpacity, widgetLocked } from '@/plugins/builtin/desktop-calendar/calendar-store'

/**
 * 桌面日历小组件（独立透明窗口，加载于 /overlay/desktop-calendar）。
 *
 * 窗口由主进程 WindowManager.createDesktopWidgetWindow 创建（透明、无边框、不置顶），
 * 显示后被主进程钉到桌面图标层之上、所有普通窗口之下（PowerShell 驻留进程校正 Z 序）。
 * 本组件只是薄壳：毛玻璃卡片外壳 + 标题栏拖动，日历四视图本体复用
 * plugins/builtin/desktop-calendar/CalendarBoard（compact 紧凑态），数据经
 * localStorage + storage 事件与插件工具页实时同步。
 *
 * 卡片不透明度由 calendar-store 的 cardOpacity 驱动（插件页滑条实时调节）；
 * widgetLocked 锁定后标题栏拖动失效（防误拖）。
 */

/* ------------------------------ 标题栏拖动 ------------------------------ */
// 手动拖拽：透明窗体上 -webkit-app-region 失效，按下后把位移增量发给主进程移动窗口
// （CALENDAR_MOVE 通道，主进程会把位置钳制在屏幕工作区内）。rAF 节流：一帧最多发一次，
// 避免高频 IPC 挤占主进程。
let lastX = 0
let lastY = 0
let moveScheduled = false
let pending: { dx: number; dy: number } | null = null

function flushMove(): void {
  moveScheduled = false
  if (!pending) return
  const { dx, dy } = pending
  pending = null
  void window.qizuo?.calendar.move(dx, dy)
}

function onHeadDown(ev: MouseEvent): void {
  if (ev.button !== 0) return
  // 位置锁定：标题栏不可拖（挂件右上角锁按钮切换，插件页/挂件实时同步）
  if (widgetLocked.value) return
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

/** 卡片底色的 alpha 值 = 插件页滑条的透明度设置 */
const cardAlpha = computed(() => String(cardOpacity.value))
</script>

<template>
  <!-- 组件即窗口：卡片居中于透明窗体，四周留白（无边框圆角观感） -->
  <div class="cal">
    <div class="cal__card" :style="{ '--cal-alpha': cardAlpha }">
      <CalendarBoard compact @header-mousedown="onHeadDown" />
    </div>
  </div>
</template>

<style>
/* 桌面日历使用透明窗体：html/body/#app 全链路透明（只覆盖 base.css 的底色），
   本组件只在 /overlay/desktop-calendar 路由（独立日历窗口）加载，不影响主窗口样式。
   !important：压过 naive-ui NGlobalStyle 等运行时注入的 body 底色（注入时机不定） */
html,
body,
#app {
  background: transparent !important;
}
</style>

<style scoped>
.cal {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  user-select: none;
}

/* 毛玻璃质感浅色半透明卡片（macOS 挂件风格）：
   底色 alpha 由 --cal-alpha 驱动（插件页滑条实时调节），backdrop-filter 提供磨砂效果。
   不设外阴影：透明窗体上阴影会被窗口边缘裁切出暗色矩形痕迹（「卡片外不透明」观感） */
.cal__card {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 396px;
  height: 596px;
  padding: 14px;
  background: rgba(255, 255, 255, var(--cal-alpha, 0.72));
  -webkit-backdrop-filter: blur(18px) saturate(1.4);
  backdrop-filter: blur(18px) saturate(1.4);
  border: 1px solid rgba(255, 255, 255, 0.55);
  border-radius: 18px;
}

/* 日历本体撑满卡片（CalendarBoard 根节点是 flex 列） */
.cal__card > :deep(.cboard) {
  flex: 1;
  min-height: 0;
}
</style>
