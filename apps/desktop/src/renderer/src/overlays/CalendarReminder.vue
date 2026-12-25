<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { NButton, NRadioButton, NRadioGroup } from '@qizuo/ui'
import { dismissBySig, snoozeBySig } from '@/plugins/builtin/desktop-calendar/reminder'
import type { CalendarReminderPayload } from '@qizuo/plugin-sdk'

/**
 * 日程到点桌面提醒弹窗（独立置顶小窗口，/overlay/calendar-reminder 路由）。
 *
 * 主进程在日程开始时经 CALENDAR_REMINDER_SHOW 弹出本窗口（420×280，屏幕右下角，
 * screen-saver 级置顶、不进任务栏）——它是 OS 级桌面弹窗，不受日历胶囊/插件页窗口
 * 尺寸约束（软件内 NModal 会被 56px 胶囊窗口裁掉，见 docs/踩坑记录.md）。
 *
 * 动作直接写 localStorage（snooze 占位 / 已提醒标记），与胶囊、插件页跨窗口共享：
 * - 稍后提醒：按所选间隔写 snooze 占位，到点任一窗口的轮询会再次弹本窗口；
 * - 知道了：写已提醒标记，本次出现不再提醒。
 */
const payload = ref<CalendarReminderPayload | null>(null)
const interval = ref(5)

onMounted(async () => {
  const res = await window.qizuo?.calendar.reminder.get()
  if (res && res.code === 'OK' && res.data) payload.value = res.data
})

function endLabel(): string {
  const p = payload.value
  if (!p?.endTime) return ''
  return ` – ${p.endTime}`
}

function onSnooze(): void {
  const p = payload.value
  if (!p) return
  snoozeBySig(p.dateKey, p.id, interval.value)
  void window.qizuo?.calendar.reminder.close()
}

function onDismiss(): void {
  const p = payload.value
  if (!p) return
  dismissBySig(p.dateKey, p.id)
  void window.qizuo?.calendar.reminder.close()
}
</script>

<template>
  <div class="crem">
    <template v-if="payload">
      <div class="crem__head">日程提醒</div>
      <div class="crem__time">
        {{ payload.time }}<template v-if="payload.endTime">{{ endLabel() }}</template>
      </div>
      <div class="crem__text" :title="payload.text">{{ payload.text }}</div>
      <div v-if="payload.desc" class="crem__desc" :title="payload.desc">{{ payload.desc }}</div>
      <div class="crem__snooze">
        <span class="crem__label">稍后提醒间隔</span>
        <n-radio-group v-model:value="interval" size="small">
          <n-radio-button :value="5">5 分钟</n-radio-button>
          <n-radio-button :value="10">10 分钟</n-radio-button>
          <n-radio-button :value="15">15 分钟</n-radio-button>
          <n-radio-button :value="30">30 分钟</n-radio-button>
        </n-radio-group>
      </div>
      <div class="crem__foot">
        <n-button size="small" type="primary" @click="onSnooze">稍后提醒</n-button>
        <n-button size="small" quaternary @click="onDismiss">知道了</n-button>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* 独立窗口：铺满 420×280 的深色卡片（窗口本身 backgroundColor 为黑，直接整页铺色） */
.crem {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100vw;
  height: 100vh;
  padding: 18px 20px;
  background: #1d1e24;
  user-select: none;
}

.crem__head {
  color: rgba(255, 255, 255, 0.55);
  font-size: 12px;
  letter-spacing: 0.05em;
}

.crem__time {
  color: #409cff;
  font-size: 22px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.crem__text {
  overflow: hidden;
  color: #f2f3f5;
  font-size: 16px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.crem__desc {
  display: -webkit-box;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.62);
  font-size: 12px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.crem__snooze {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
}

.crem__label {
  color: rgba(255, 255, 255, 0.55);
  font-size: 12px;
}

.crem__foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
