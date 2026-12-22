<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { CalendarOutline, ChevronBackOutline, ChevronForwardOutline, NButton, NIcon, NSlider } from '@qizuo/ui'
import { useToastStore } from '@/stores/toast'
import CalendarBoard from './CalendarBoard.vue'
import {
  CHIP_COLORS,
  QUADRANTS,
  buildMonthGrid,
  cardOpacity,
  dateKey,
  parseKey,
  schedules,
  selectDate,
  selectedKey,
  todos
} from './calendar-store'

/**
 * 桌面日历 · 主窗口工具页（macOS 日历/提醒事项风格）。
 *
 * 左窄栏：迷你月历（点选日期）+「我的日历」图例与四象限统计 +「桌面挂件」开关卡；
 * 右主区：完整四视图日历（复用 CalendarBoard，compact=false 完整态）。
 * 桌面挂件是独立透明窗口（/overlay/desktop-calendar，同一套 CalendarBoard compact 态），
 * 数据同存 localStorage，经 storage 事件实时同步——本页与挂件看到的是同一份数据。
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

        <!-- 桌面挂件开关卡 -->
        <section class="dcal__widget">
          <h3 class="dcal__section-title">
            <n-icon :size="14" :component="CalendarOutline" />
            桌面挂件
          </h3>
          <div class="dcal__widget-row">
            <span class="dcal__widget-state" :class="{ 'dcal__widget-state--on': visible }">
              {{ visible ? '正在显示' : '已隐藏' }}
            </span>
            <n-button size="small" type="primary" :loading="busy" @click="toggle">
              {{ visible ? '在桌面隐藏' : '在桌面显示' }}
            </n-button>
          </div>
          <div class="dcal__widget-opacity">
            <span class="dcal__widget-opacity-label">卡片透明度 {{ opacityPercent }}%</span>
            <n-slider
              v-model:value="opacityPercent"
              :min="10"
              :max="100"
              :step="5"
              :format-tooltip="(v: number) => `${v}%`"
            />
          </div>
          <p class="dcal__widget-hint">
            挂件钉在桌面图标层之上、所有普通窗口之下，可直接点击互动；按住挂件标题栏可拖动位置，
            标题栏右侧锁按钮可锁定位置防误拖。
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
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 16px;
  box-shadow: 0 1px 24px rgba(15, 23, 42, 0.06);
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
  background: #f7f7f8;
  border-right: 1px solid rgba(15, 23, 42, 0.08);
}

.dcal__section-title {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0 0 8px;
  color: #1d1d1f;
  font-size: 12px;
  font-weight: 600;
}

/* 迷你月历 */
.dcal__mini-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.dcal__mini-title {
  color: #1d1d1f;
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
  color: #6e6e73;
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.dcal__mini-nav:hover {
  color: #1d1d1f;
  background: rgba(15, 23, 42, 0.06);
}

.dcal__mini-week {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  margin-bottom: 2px;
}

.dcal__mini-week span {
  color: #a1a1a6;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}

.dcal__mini-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 1px;
}

.dcal__mini-day {
  height: 22px;
  padding: 0;
  color: #1d1d1f;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  background: transparent;
  border: none;
  border-radius: 50%;
  cursor: pointer;
}

.dcal__mini-day:hover {
  background: rgba(10, 132, 255, 0.1);
}

.dcal__mini-day--dim {
  color: #c7c7cc;
}

.dcal__mini-day--today {
  color: #ffffff;
  font-weight: 700;
  background: #0a84ff;
}

/* 选中态：与今天同高亮叠加时今天优先（后写的规则胜出） */
.dcal__mini-day--selected {
  box-shadow: inset 0 0 0 1.5px #0a84ff;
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
  color: #6e6e73;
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
  color: #3c3c43;
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dcal__quad-stat-count {
  flex: none;
  min-width: 18px;
  color: #6e6e73;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
  background: rgba(120, 120, 128, 0.14);
  border-radius: 8px;
}

/* 桌面挂件卡 */
.dcal__widget {
  margin-top: auto;
  padding: 10px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.08);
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
  color: #6e6e73;
  font-size: 11px;
}

.dcal__widget-state--on {
  color: #34c759;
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
  color: #a1a1a6;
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
  background: #ffffff;
}
</style>
