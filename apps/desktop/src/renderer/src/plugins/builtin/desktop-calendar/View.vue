<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  CalendarOutline,
  ChevronBackOutline,
  ChevronForwardOutline,
  CloseOutline,
  NButton,
  NIcon,
  NSlider
} from '@qizuo/ui'
import { useToastStore } from '@/stores/toast'
import CalendarBoard from './CalendarBoard.vue'
import {
  addBacklog,
  backlog,
  removeBacklog,
  CHIP_COLORS,
  QUADRANTS,
  buildMonthGrid,
  cardOpacity,
  dateKey,
  parseKey,
  schedules,
  selectDate,
  selectedKey,
  todos,
  type BacklogItem
} from './calendar-store'

/**
 * 桌面日历 · 主窗口工具页（macOS 日历/提醒事项风格）。
 *
 * 左窄栏：迷你月历（点选日期）+「我的日历」图例与四象限统计 +「吸附胶囊」开关卡；
 * 右主区：完整四视图日历（复用 CalendarBoard，compact=false 完整态）。
 * 吸附胶囊是独立透明窗口（/overlay/desktop-calendar，点击弹出 CalendarBoard 完整面板），
 * 数据同存 localStorage，经 storage 事件实时同步——本页与胶囊面板看到的是同一份数据。
 */

const toast = useToastStore()

/* ------------------------------ 迷你月历（左栏） ------------------------------ */

const now0 = new Date()
const miniYear = ref(now0.getFullYear())
const miniMonth = ref(now0.getMonth()) // 0 基
const todayKey = dateKey(new Date())

const miniCells = computed(() => buildMonthGrid(miniYear.value, miniMonth.value, schedules.value, todayKey))

function miniPrev(): void {
  if (miniMonth.value === 0) {
    miniYear.value -= 1
    miniMonth.value = 11
  } else {
    miniMonth.value -= 1
  }
}

function miniNext(): void {
  if (miniMonth.value === 11) {
    miniYear.value += 1
    miniMonth.value = 0
  } else {
    miniMonth.value += 1
  }
}

// 主区选中日期变化（含点挂件/周历等间接变化）时，迷你月历跟随到对应月份
watch(selectedKey, (key) => {
  const d = parseKey(key)
  miniYear.value = d.getFullYear()
  miniMonth.value = d.getMonth()
})

/* ------------------------------ 我的日历（图例 + 四象限统计） ------------------------------ */

function todosInQuadrant(q: number): number {
  return todos.value.filter((t) => t.quadrant === q).length
}

/* ------------------------------ 待规划事项（与桌面挂件共用数据） ------------------------------ */

/** 新条目输入框内容 */
const newBacklog = ref('')

/** 回车添加：成功后清空输入框 */
function submitBacklog(): void {
  if (addBacklog(newBacklog.value)) newBacklog.value = ''
}

/* ------------------------------ 桌面挂件开关卡（左栏） ------------------------------ */

const visible = ref(false)
const busy = ref(false)

/** 滑条用百分比整数（10–100），底层 store 存 0.1–1 */
const opacityPercent = computed({
  get: () => Math.round(cardOpacity.value * 100),
  set: (v: number) => {
    cardOpacity.value = Math.max(10, Math.min(100, v)) / 100
  }
})

async function refresh(): Promise<void> {
  try {
    const res = await window.qizuo?.calendar.state()
    if (res && res.code === 'OK' && res.data) visible.value = res.data.visible
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '查询桌面日历状态失败')
  }
}

async function toggle(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const res = await window.qizuo?.calendar.toggle()
    if (res && res.code === 'OK') {
      visible.value = Boolean(res.data)
    } else {
      toast.error(res?.message ?? '切换桌面日历失败')
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '切换桌面日历失败')
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  void refresh()
})

/* ------------------------------ 待规划事项拖拽到日历 ------------------------------ */

/** 拖起待规划事项：带上 id（drop 端用它找回条目）与纯文本兜底 */
function onBacklogDragStart(ev: DragEvent, item: BacklogItem): void {
  if (ev.dataTransfer) {
    ev.dataTransfer.setData('application/x-qz-backlog', item.id)
    ev.dataTransfer.setData('text/plain', item.text)
    ev.dataTransfer.effectAllowed = 'copyMove'
  }
}
</script>

<template>
  <div class="dcal">
    <div class="dcal__layout">
      <!-- ============ 左窄栏 ============ -->
      <aside class="dcal__side">
        <!-- 迷你月历 -->
        <section class="dcal__mini">
          <div class="dcal__mini-head">
            <button class="dcal__mini-nav" type="button" aria-label="上个月" @click="miniPrev">
              <n-icon :size="12" :component="ChevronBackOutline" />
            </button>
            <span class="dcal__mini-title">{{ miniYear }} 年 {{ miniMonth + 1 }} 月</span>
            <button class="dcal__mini-nav" type="button" aria-label="下个月" @click="miniNext">
              <n-icon :size="12" :component="ChevronForwardOutline" />
            </button>
          </div>
          <div class="dcal__mini-week">
            <span v-for="w in ['一', '二', '三', '四', '五', '六', '日']" :key="w">{{ w }}</span>
          </div>
          <div class="dcal__mini-grid">
            <button
              v-for="cell in miniCells"
              :key="cell.key"
              type="button"
              class="dcal__mini-day"
              :class="{
                'dcal__mini-day--dim': !cell.inMonth,
                'dcal__mini-day--today': cell.isToday,
                'dcal__mini-day--selected': cell.key === selectedKey
              }"
              @click="selectDate(cell.key)"
            >
              {{ cell.day }}
            </button>
          </div>
        </section>

        <!-- 我的日历：日程配色图例 + 四象限统计 -->
        <section class="dcal__legend">
          <h3 class="dcal__section-title">我的日历</h3>
          <div class="dcal__legend-row" title="日程条按此顺序循环着色">
            <span
              v-for="c in CHIP_COLORS"
              :key="c"
              class="dcal__legend-dot"
              :style="{ background: c }"
            />
            <span class="dcal__legend-label">日程配色</span>
          </div>
          <ul class="dcal__quad-stats">
            <li v-for="q in QUADRANTS" :key="q.key" class="dcal__quad-stat">
              <span class="dcal__legend-dot" :style="{ background: q.color }" />
              <span class="dcal__quad-stat-title">{{ q.title }}</span>
              <span class="dcal__quad-stat-count">{{ todosInQuadrant(q.key) }}</span>
            </li>
          </ul>
        </section>

        <!-- 待规划事项：挂件左栏候选清单，拖拽到挂件日历格转为日程 -->
        <section class="dcal__backlog">
          <h3 class="dcal__section-title">
            待规划事项
            <span class="dcal__backlog-badge">{{ backlog.length }}</span>
          </h3>
          <p class="dcal__backlog-hint">按住拖到右侧日历格上，转为当日日程</p>
          <ul class="dcal__backlog-list">
            <li
              v-for="item in backlog"
              :key="item.id"
              class="dcal__backlog-item"
              draggable="true"
              @dragstart="onBacklogDragStart($event, item)"
            >
              <span class="dcal__backlog-text">{{ item.text }}</span>
              <button class="dcal__backlog-del" type="button" title="删除" @click="removeBacklog(item.id)">
                <n-icon :size="11" :component="CloseOutline" />
              </button>
            </li>
            <li v-if="backlog.length === 0" class="dcal__backlog-empty">暂无待规划事项</li>
          </ul>
          <input
            v-model="newBacklog"
            class="dcal__backlog-input"
            type="text"
            placeholder="输入后回车添加"
            @keydown.enter.prevent="submitBacklog"
          />
        </section>

        <!-- 桌面挂件开关卡 -->
        <section class="dcal__widget">
          <h3 class="dcal__section-title">
            <n-icon :size="14" :component="CalendarOutline" />
            吸附胶囊
          </h3>
          <div class="dcal__widget-row">
            <span class="dcal__widget-state" :class="{ 'dcal__widget-state--on': visible }">
              {{ visible ? '正在显示' : '已隐藏' }}
            </span>
            <n-button size="small" type="primary" :loading="busy" @click="toggle">
              {{ visible ? '隐藏胶囊' : '显示胶囊' }}
            </n-button>
          </div>
          <div class="dcal__widget-opacity">
            <span class="dcal__widget-opacity-label">胶囊透明度 {{ opacityPercent }}%</span>
            <n-slider
              v-model:value="opacityPercent"
              :min="10"
              :max="100"
              :step="5"
              :format-tooltip="(v: number) => `${v}%`"
            />
          </div>
          <p class="dcal__widget-hint">
            胶囊悬浮吸附在屏幕左/上/右边缘（始终在其他窗口之上）：点击弹出完整日历面板（面板透明度固定，保证可读），
            收起按钮切回胶囊；按住胶囊或面板头部拖动，靠近哪条边就吸附哪条边。
          </p>
        </section>
      </aside>

      <!-- ============ 右主区：完整四视图 ============ -->
      <main class="dcal__main">
        <CalendarBoard />
      </main>
    </div>
  </div>
</template>

<style scoped>
/*
 * 浅色固定风格（与挂件一致的 macOS 观感）：面板白卡片 + 蓝色主色。
 * 页面背景跟随应用主题，日历面板本身固定浅色（manifest.layout='fill' 锁定高度）。
 */
.dcal {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-height: 540px;
}

.dcal__layout {
  display: flex;
  overflow: hidden;
  width: 100%;
  height: 100%;
  background: var(--qz-surface);
  border: 1px solid var(--qz-border);
  border-radius: 16px;
  box-shadow: var(--qz-shadow);
  font-family: -apple-system, 'PingFang SC', 'Segoe UI', sans-serif;
}

/* ------------------------------ 左窄栏 ------------------------------ */
.dcal__side {
  display: flex;
  flex-direction: column;
  flex: none;
  gap: 16px;
  box-sizing: border-box;
  width: 232px;
  padding: 14px 12px;
  overflow-y: auto;
  background: var(--qz-surface-2);
  border-right: 1px solid var(--qz-border);
}

.dcal__section-title {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0 0 8px;
  color: var(--qz-text);
  font-size: 12px;
  font-weight: 600;
}

/* 迷你月历 */
/* 迷你月历与图例卡：高度固定不参与挤压（左栏空间不够时只让待规划列表内部滚动，
   否则 flex 列默认 flex-shrink:1 会把迷你月历的行压扁） */
.dcal__mini,
.dcal__legend {
  flex: none;
}

.dcal__mini-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.dcal__mini-title {
  color: var(--qz-text);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.dcal__mini-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  color: var(--qz-text-2);
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.dcal__mini-nav:hover {
  color: var(--qz-text);
  background: var(--qz-surface-2);
}

.dcal__mini-week {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  margin-bottom: 2px;
}

.dcal__mini-week span {
  color: var(--qz-text-3);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}

.dcal__mini-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}

.dcal__mini-day {
  height: 24px;
  padding: 0;
  color: var(--qz-text);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  background: transparent;
  border: none;
  border-radius: 50%;
  cursor: pointer;
}

.dcal__mini-day:hover {
  background: var(--qz-primary-weak);
}

.dcal__mini-day--dim {
  color: var(--qz-text-3);
}

.dcal__mini-day--today {
  color: var(--qz-primary-text);
  font-weight: 700;
  background: var(--qz-primary);
}

/* 选中态：与今天同高亮叠加时今天优先（后写的规则胜出） */
.dcal__mini-day--selected {
  box-shadow: inset 0 0 0 1.5px var(--qz-primary);
}

.dcal__mini-day--selected.dcal__mini-day--today {
  box-shadow: none;
}

/* 图例与统计 */
.dcal__legend-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
}

.dcal__legend-dot {
  display: inline-block;
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.dcal__legend-label {
  color: var(--qz-text-2);
  font-size: 11px;
}

.dcal__quad-stats {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dcal__quad-stat {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dcal__quad-stat-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--qz-text);
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dcal__quad-stat-count {
  flex: none;
  min-width: 18px;
  color: var(--qz-text-2);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
  background: var(--qz-surface-3);
  border-radius: 8px;
}

/* 待规划事项卡（浅色，与左栏卡片一致） */
.dcal__backlog {
  padding: 10px;
  background: var(--qz-surface);
  border: 1px solid var(--qz-border);
  border-radius: 12px;
}

.dcal__backlog-badge {
  min-width: 18px;
  margin-left: auto;
  color: var(--qz-text-2);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
  background: var(--qz-surface-3);
  border-radius: 8px;
}

.dcal__backlog-hint {
  margin: 0 0 8px;
  color: var(--qz-text-3);
  font-size: 10px;
}

.dcal__backlog-list {
  max-height: 140px;
  margin: 0 0 8px;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.dcal__backlog-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 2px;
  border-radius: 6px;
  cursor: grab;
}

.dcal__backlog-item:active {
  cursor: grabbing;
}

.dcal__backlog-item:hover {
  background: var(--qz-surface-2);
}

.dcal__backlog-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--qz-text);
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dcal__backlog-del {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  color: var(--qz-text-3);
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: 4px;
}

.dcal__backlog-del:hover {
  color: var(--qz-danger);
  background: var(--qz-danger-weak);
}

.dcal__backlog-empty {
  color: var(--qz-text-3);
  font-size: 11px;
  line-height: 20px;
  text-align: center;
}

.dcal__backlog-input {
  box-sizing: border-box;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  color: var(--qz-text);
  font-size: 11px;
  background: var(--qz-surface-2);
  border: 1px solid var(--qz-border);
  border-radius: 7px;
  outline: none;
}

.dcal__backlog-input:focus {
  border-color: var(--qz-primary);
  background: var(--qz-surface);
}

.dcal__backlog-input::placeholder {
  color: var(--qz-text-3);
}

/* 桌面挂件卡 */
.dcal__widget {
  margin-top: auto;
  padding: 10px;
  background: var(--qz-surface);
  border: 1px solid var(--qz-border);
  border-radius: 12px;
}

.dcal__widget-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.dcal__widget-state {
  color: var(--qz-text-2);
  font-size: 11px;
}

.dcal__widget-state--on {
  color: var(--qz-success);
  font-weight: 600;
}

.dcal__widget-opacity {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 10px;
}

.dcal__widget-opacity-label {
  color: var(--qz-text-2, #6e6e73);
  font-size: 12px;
}

.dcal__widget-hint {
  margin: 0;
  color: var(--qz-text-3);
  font-size: 10px;
  line-height: 1.6;
}

/* ------------------------------ 右主区 ------------------------------ */
.dcal__main {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  padding: 14px 16px;
  background: var(--qz-surface);
}
</style>
