<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NButton, NIcon, CalendarOutline, ChevronBackOutline, ChevronForwardOutline } from '@qizuo/ui'
import CalendarBoard from '@/plugins/builtin/desktop-calendar/CalendarBoard.vue'
import {
  cardOpacity,
  findUpcoming,
  schedules,
  type UpcomingEvent
} from '@/plugins/builtin/desktop-calendar/calendar-store'
import {
  activeTip,
  findActiveEvent,
  useScheduleReminder,
  type ActiveReminder
} from '@/plugins/builtin/desktop-calendar/reminder'
import { isUiDark } from '@/composables/useTheme'
import { lunarText } from '@shared/toolkit/lunar'
import { WEEK_LABELS } from '@/plugins/builtin/desktop-calendar/calendar-store'

/**
 * 日历吸附胶囊（独立透明窗口，加载于 /overlay/desktop-calendar）。
 *
 * 形态：屏幕工作区左右缘的竖向胶囊（56×230），点击弹出完整日历面板（680×600），
 * 面板头部/收起按钮切回胶囊。窗口尺寸与落位由主进程管理（desktop-calendar-service）：
 * 拖动纵向自由、横向始终吸附边缘（跨屏幕中线自动换边）；本组件只负责两态布局与交互。
 * 数据经 localStorage + storage 事件与插件工具页实时同步。
 */

/* ------------------------------ 模式与落位 ------------------------------ */

const mode = ref<'pill' | 'panel'>('pill')
const edge = ref<'left' | 'top' | 'right'>('right')

function applyPlacement(p: { mode: 'pill' | 'panel'; edge: 'left' | 'top' | 'right' } | null | undefined): void {
  if (!p) return
  mode.value = p.mode
  edge.value = p.edge
}

onMounted(async () => {
  // 窗口可能比渲染层先以旧尺寸存在（热重载/复用）：从主进程取当前落位恢复布局
  const res = await window.qizuo?.calendar.state()
  if (res && res.code === 'OK' && res.data) applyPlacement(res.data)
})

async function setMode(m: 'pill' | 'panel'): Promise<void> {
  const res = await window.qizuo?.calendar.mode(m)
  if (res && res.code === 'OK') applyPlacement(res.data)
}

/* ------------------------------ 拖动（胶囊与面板头部共用） ------------------------------ */
// 手动拖拽：透明窗体上 -webkit-app-region 失效，按下后把位移增量发给主进程移动窗口
// （CALENDAR_MOVE 通道，主进程钳制工作区并吸附边缘）。rAF 节流：一帧最多发一次。
// 胶囊整体可拖；位移小于阈值视为点击（展开面板）。
let startX = 0
let startY = 0
let lastX = 0
let lastY = 0
let moved = false
let moveScheduled = false
let pending: { dx: number; dy: number } | null = null

function flushMove(): void {
  moveScheduled = false
  if (!pending) return
  const { dx, dy } = pending
  pending = null
  void window.qizuo?.calendar.move(dx, dy).then((res) => {
    if (res && res.code === 'OK' && res.data) applyPlacement(res.data)
  })
}

function onDragDown(ev: MouseEvent, clickable: boolean): void {
  if (ev.button !== 0) return
  startX = ev.screenX
  startY = ev.screenY
  lastX = ev.screenX
  lastY = ev.screenY
  moved = false
  const move = (e: MouseEvent): void => {
    const dx = e.screenX - lastX
    const dy = e.screenY - lastY
    if (dx === 0 && dy === 0) return
    if (Math.abs(e.screenX - startX) + Math.abs(e.screenY - startY) > 5) moved = true
    lastX = e.screenX
    lastY = e.screenY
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
    // 胶囊整体可点：几乎没拖动时展开面板
    if (clickable && !moved) void setMode('panel')
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

/* ------------------------------ 临近日程提醒 ------------------------------ */

// 启动提醒轮询（系统通知 + 到点弹桌面级提醒窗；与插件页共用去重标记）
useScheduleReminder()

/** 30s 时钟：驱动「临近日程」检测刷新 */
const nowTick = ref(Date.now())
window.setInterval(() => {
  nowTick.value = Date.now()
}, 30_000)

/** 临近日程（开始前 60 分钟）或进行中的日程：触发胶囊红点脉冲；null = 无 */
const nextEvent = computed(() => {
  const now = new Date(nowTick.value)
  return findUpcoming(schedules.value, 60, now) ?? findActiveEvent(now)
})
const nextEventTitle = computed(() => {
  const ev = nextEvent.value
  if (!ev) return ''
  if ('endMinutes' in ev) return activeTip(ev as ActiveReminder)
  const mins = Math.max(1, Math.round((ev as UpcomingEvent).minutesUntil))
  return `${ev.item.time ?? ''} ${ev.item.text} · ${mins} 分钟后开始`
})

/* ------------------------------ 胶囊内容 ------------------------------ */

const now = new Date()
const dayNum = now.getDate()
const monthLabel = `${now.getMonth() + 1}月`
const weekLabel = `周${WEEK_LABELS[(now.getDay() + 6) % 7] ?? ''}`
const lunarLabel = lunarText(now)

/** 当月天数与月进度（胶囊细进度条：本月走到第几天） */
const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
const monthProgress = Math.round((dayNum / daysInMonth) * 100)

/** 面板/胶囊底色 alpha（滑条只控制胶囊；面板固定高不透明保证可读） */
const panelAlpha = '0.96'
const pillAlpha = computed(() => String(cardOpacity.value))
</script>

<template>
  <div class="cap" :class="[`cap--${edge}`, { 'cap--dark': isUiDark }]">
    <!-- 收起态：边缘竖向胶囊 -->
    <div
      v-if="mode === 'pill'"
      class="cap__pill"
      :style="{ '--cap-alpha': pillAlpha }"
      title="点击展开日历，按住拖动"
      @mousedown="onDragDown($event, true)"
    >
      <span v-if="nextEvent" class="cap__pill-alert-dot" :title="nextEventTitle" />
      <span class="cap__pill-month">{{ monthLabel }}</span>
      <span class="cap__pill-day">{{ dayNum }}</span>
      <span class="cap__pill-week">{{ weekLabel }}</span>
      <span class="cap__pill-progress" :title="`${monthLabel} ${dayNum}/${daysInMonth} 日`">
        <i :style="{ width: `${monthProgress}%` }" />
      </span>
      <span class="cap__pill-lunar">{{ lunarLabel }}</span>
      <span class="cap__pill-arrow"><n-icon :size="14" :component="ChevronBackOutline" /></span>
    </div>

    <!-- 展开态：完整日历面板 -->
    <div v-else class="cap__panel" :style="{ '--cap-alpha': panelAlpha }">
      <header class="cap__head" @mousedown="onDragDown($event, false)">
        <span class="cap__head-icon"><n-icon :size="15" :component="CalendarOutline" /></span>
        <span class="cap__head-title">日历</span>
        <n-button quaternary size="tiny" class="cap__head-collapse" title="收起为胶囊" @click="setMode('pill')">
          <n-icon :size="16" :component="ChevronForwardOutline" />
        </n-button>
      </header>
      <div class="cap__board">
        <CalendarBoard :compact="false" />
      </div>
    </div>
  </div>
</template>

<style>
/* 日历胶囊窗口：html/body/#app 全链路透明（只覆盖 base.css 的底色），
   本组件只在 /overlay/desktop-calendar 路由（独立日历窗口）加载，不影响主窗口样式。
   !important：压过 naive-ui NGlobalStyle 等运行时注入的 body 底色（注入时机不定） */
html,
body,
#app {
  background: transparent !important;
}
</style>

<style scoped>
.cap {
  position: fixed;
  inset: 0;
  user-select: none;
  background: transparent;
}

/* 胶囊/面板底色：浅色「瓷白」/ 深色「夜空」渐变，跟随应用主题（.cap--dark 由 isUiDark 驱动）。
   alpha 由 --cap-alpha 驱动（插件页滑条实时调节）；inset 高光只画在边框内，透明窗体安全。
   贴边一侧的小圆角 + 内侧大圆角，观感是从屏幕边缘「长」出来的 */
.cap__pill,
.cap__panel {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow: hidden;
  cursor: default;
  transition:
    background 0.25s ease,
    border-color 0.25s ease,
    filter 0.2s ease;
}

.cap__pill {
  background: linear-gradient(168deg, rgba(255, 255, 255, var(--cap-alpha, 0.9)), rgba(238, 241, 250, var(--cap-alpha, 0.9)));
  border: 1px solid rgba(15, 23, 42, 0.1);
}

.cap__panel {
  background: linear-gradient(180deg, rgba(255, 255, 255, var(--cap-alpha, 0.96)), rgba(244, 246, 252, var(--cap-alpha, 0.96)));
  border: 1px solid rgba(15, 23, 42, 0.1);
}

.cap--dark .cap__pill {
  background: linear-gradient(
    168deg,
    rgba(32, 40, 98, var(--cap-alpha, 0.9)) 0%,
    rgba(13, 17, 48, var(--cap-alpha, 0.9)) 55%,
    rgba(8, 10, 32, var(--cap-alpha, 0.9)) 100%
  );
  border-color: rgba(255, 255, 255, 0.14);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
}

.cap--dark .cap__panel {
  background: linear-gradient(
    180deg,
    rgba(20, 26, 68, var(--cap-alpha, 0.96)) 0%,
    rgba(10, 13, 38, var(--cap-alpha, 0.96)) 100%
  );
  border-color: rgba(255, 255, 255, 0.14);
}

/* 悬浮呼吸：深色轻微提亮（不加边框线/内环） */
.cap--dark .cap__pill:hover {
  filter: brightness(1.18);
}

.cap--right .cap__pill,
.cap--right .cap__panel {
  border-left-color: rgba(15, 23, 42, 0.14);
}
.cap--left .cap__pill,
.cap--left .cap__panel {
  border-right-color: rgba(15, 23, 42, 0.14);
}
.cap--dark.cap--right .cap__pill,
.cap--dark.cap--right .cap__panel {
  border-left-color: rgba(255, 255, 255, 0.18);
}
.cap--dark.cap--left .cap__pill,
.cap--dark.cap--left .cap__panel {
  border-right-color: rgba(255, 255, 255, 0.18);
}

/* ------------------------------ 胶囊 ------------------------------ */

.cap__pill {
  position: relative;
  align-items: center;
  justify-content: center;
  gap: 3px;
  cursor: grab;
}
.cap__pill:active {
  cursor: grabbing;
}
/* 星点微光层（深色主题）：伪元素画星，内容抬到其上 */
.cap__pill > * {
  position: relative;
}
.cap--dark .cap__pill::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    radial-gradient(circle 1px at 18% 7%, rgba(255, 255, 255, 0.75) 40%, transparent 60%),
    radial-gradient(circle 1px at 74% 16%, rgba(255, 255, 255, 0.45) 40%, transparent 60%),
    radial-gradient(circle 1.5px at 46% 30%, rgba(255, 255, 255, 0.55) 40%, transparent 60%),
    radial-gradient(circle 1px at 86% 44%, rgba(255, 255, 255, 0.4) 40%, transparent 60%),
    radial-gradient(circle 1px at 26% 56%, rgba(255, 255, 255, 0.5) 40%, transparent 60%),
    radial-gradient(circle 1.5px at 62% 72%, rgba(255, 255, 255, 0.45) 40%, transparent 60%),
    radial-gradient(circle 1px at 38% 88%, rgba(255, 255, 255, 0.35) 40%, transparent 60%);
  background-repeat: no-repeat;
  animation: cap-twinkle 5s ease-in-out infinite alternate;
}
@keyframes cap-twinkle {
  from {
    opacity: 0.35;
  }
  to {
    opacity: 0.9;
  }
}
@media (prefers-reduced-motion: reduce) {
  .cap--dark .cap__pill::before {
    animation: none;
  }
}

/* 临近日程提醒态：右上角红点脉冲（无呼吸灯内环；红点规则在 .cap__pill > * 之后，absolute 不被覆盖） */
.cap__pill-alert-dot {
  position: absolute;
  top: 9px;
  right: 9px;
  width: 7px;
  height: 7px;
  background: #ff453a;
  border-radius: 50%;
  box-shadow: 0 0 6px rgba(255, 69, 58, 0.75);
  animation: cap-alert-dot 1.3s ease-in-out infinite;
}
@keyframes cap-alert-dot {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.5;
    transform: scale(0.72);
  }
}
@media (prefers-reduced-motion: reduce) {
  .cap__pill-alert-dot {
    animation: none;
  }
}
/* 左/右缘：竖向胶囊，贴边一侧小角、内侧大角 */
.cap--right .cap__pill {
  border-radius: 14px 4px 4px 14px;
}
.cap--left .cap__pill {
  border-radius: 4px 14px 14px 4px;
}
/* 上缘：横向胶囊，底侧两角大圆、贴顶两角小圆 */
.cap--top .cap__pill {
  flex-direction: row;
  gap: 10px;
  border-radius: 4px 4px 14px 14px;
}

.cap__pill-month {
  font-size: 11px;
  color: rgba(15, 23, 42, 0.55);
  letter-spacing: 2px;
}
.cap--dark .cap__pill-month {
  color: rgba(255, 255, 255, 0.66);
}
.cap__pill-day {
  font-family: Georgia, 'Palatino Linotype', 'Times New Roman', 'Songti SC', serif;
  font-size: 30px;
  font-weight: 700;
  font-variant-numeric: lining-nums;
  color: #1d1d1f;
  line-height: 1.1;
  letter-spacing: 1px;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}
.cap--dark .cap__pill-day {
  color: #fff;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
}
.cap--top .cap__pill-day {
  font-size: 24px;
}
.cap__pill-week {
  font-size: 12px;
  color: rgba(15, 23, 42, 0.6);
}
.cap--dark .cap__pill-week {
  color: rgba(255, 255, 255, 0.78);
}
/* 月进度细条：本月走到第几天（上缘横向胶囊空间有限，隐藏） */
.cap__pill-progress {
  flex: none;
  width: 18px;
  height: 3px;
  margin-top: 8px;
  overflow: hidden;
  background: rgba(15, 23, 42, 0.12);
  border-radius: 2px;
}
.cap__pill-progress i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #0a84ff, #5ac8fa);
  border-radius: 2px;
  transition: width 0.4s ease;
}
.cap--dark .cap__pill-progress {
  background: rgba(255, 255, 255, 0.16);
}
.cap--dark .cap__pill-progress i {
  background: linear-gradient(90deg, #7dd3fc, #ffd166);
}
.cap--top .cap__pill-progress {
  display: none;
}
.cap__pill-lunar {
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px solid rgba(15, 23, 42, 0.12);
  writing-mode: vertical-rl;
  font-size: 11px;
  color: #d97706;
  letter-spacing: 3px;
}
.cap--dark .cap__pill-lunar {
  border-top-color: rgba(255, 255, 255, 0.12);
  color: #ffd166;
  text-shadow: 0 0 6px rgba(255, 209, 102, 0.3);
}
/* 上缘横向胶囊：农历与分隔线转为横向 */
.cap--top .cap__pill-lunar {
  margin-top: 0;
  margin-left: 2px;
  padding-top: 0;
  padding-left: 10px;
  border-top: none;
  border-left: 1px solid rgba(15, 23, 42, 0.12);
  writing-mode: horizontal-tb;
  letter-spacing: 1px;
}
.cap--dark.cap--top .cap__pill-lunar {
  border-left-color: rgba(255, 255, 255, 0.12);
}
.cap__pill-arrow {
  margin-top: 8px;
  color: rgba(15, 23, 42, 0.4);
  transition: color 0.2s ease;
}
.cap--dark .cap__pill-arrow {
  color: rgba(255, 255, 255, 0.45);
}
.cap__pill:hover .cap__pill-arrow {
  color: var(--qz-primary, #0a84ff);
}
.cap--dark .cap__pill:hover .cap__pill-arrow {
  color: #7dd3fc;
}
.cap--top .cap__pill-arrow {
  margin-top: 0;
}
/* 箭头指向面板弹出方向：右缘胶囊面板向左弹（‹）、左缘向右弹（›）、上缘向下弹（▼） */
.cap--left .cap__pill-arrow {
  transform: rotate(180deg);
}
.cap--top .cap__pill-arrow {
  transform: rotate(-90deg);
}

/* ------------------------------ 面板 ------------------------------ */

.cap__panel {
  /* 默认直角；贴边一侧两角保持直角，内侧两角圆角。
     不设 box-shadow：透明窗体上阴影会填满圆角外的方形角落，圆角看起来像直角
     （阴影超出窗口矩形的部分还会被裁出暗色痕迹，见 docs/踩坑记录.md） */
  border-radius: 0;
}
.cap--right .cap__panel {
  border-radius: 14px 0 0 14px;
}
.cap--left .cap__panel {
  border-radius: 0 14px 14px 0;
}
.cap--top .cap__panel {
  border-radius: 0 0 14px 14px;
}

.cap__head {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 38px;
  padding: 0 8px 0 14px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
  cursor: grab;
  flex: none;
}
.cap--dark .cap__head {
  border-bottom-color: rgba(255, 255, 255, 0.1);
}
.cap__head:active {
  cursor: grabbing;
}
.cap__head-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  color: #0a84ff;
  background: rgba(10, 132, 255, 0.12);
  border-radius: 7px;
}
.cap--dark .cap__head-icon {
  color: #7dd3fc;
  background: rgba(125, 211, 252, 0.14);
}
.cap__head-title {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.5px;
  color: #1d1d1f;
  flex: 1;
}
.cap--dark .cap__head-title {
  color: #fff;
}
.cap__head-collapse {
  color: rgba(15, 23, 42, 0.6);
}
.cap--dark .cap__head-collapse {
  color: rgba(255, 255, 255, 0.7);
}
/* 收起按钮指向胶囊回去的方向：右缘面板收回右侧（›）、左缘（‹）、上缘（▲） */
.cap--left .cap__head-collapse {
  transform: rotate(180deg);
}
.cap--top .cap__head-collapse {
  transform: rotate(-90deg);
}

/* 日历本体撑满面板剩余高度。
   CalendarBoard 完整态自身不带内边距（插件页由 .dcal__main 提供留白），
   胶囊面板这里补上——否则标题/日程条/编辑栏全部顶到窗口边缘 */
.cap__board {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
  box-sizing: border-box;
  padding: 6px 10px 10px;
}

/* CalendarBoard 自带 html[data-theme='dark'] 深色适配（见 CalendarBoard.vue 末尾），
   胶囊窗口的 useTheme 会把主题写入 data-theme，无需在此重复覆盖 */
.cap__board > :deep(.cboard) {
  flex: 1;
  min-height: 0;
}
</style>
