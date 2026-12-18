<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CheckmarkOutline,
  CopyOutline,
  ListOutline,
  NAlert,
  NButton,
  NCheckbox,
  NCheckboxGroup,
  NIcon,
  NInput,
  NInputNumber,
  NSelect,
  NTag,
  TimeOutline
} from '@qizuo/ui'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import {
  CRON_PRESETS,
  buildCronExpression,
  describeCron,
  nextRuns,
  validateCron,
  type CronFrequency
} from '@shared/toolkit/cron'

const toast = useToastStore()

const expression = ref('0 9 * * 1-5')

/* ------------------------------ 可视化构建器 ------------------------------ */
const frequency = ref<CronFrequency>('daily')
const interval = ref(5)
const minute = ref(0)
const hour = ref(9)
const weekdays = ref<number[]>([1, 2, 3, 4, 5])
const dayOfMonth = ref(1)

const FREQUENCY_OPTIONS = [
  { label: '每分钟', value: 'minute' },
  { label: '每小时', value: 'hour' },
  { label: '每天', value: 'daily' },
  { label: '每周', value: 'weekly' },
  { label: '每月', value: 'monthly' }
]

const WEEKDAY_OPTIONS = [
  { label: '周日', value: 0 },
  { label: '周一', value: 1 },
  { label: '周二', value: 2 },
  { label: '周三', value: 3 },
  { label: '周四', value: 4 },
  { label: '周五', value: 5 },
  { label: '周六', value: 6 }
]

const MINUTE_OPTIONS = Array.from({ length: 12 }, (_, i) => i * 5).map((v) => ({
  label: `${String(v).padStart(2, '0')} 分`,
  value: v
}))

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => ({
  label: `${String(i).padStart(2, '0')} 时`,
  value: i
}))

const DAY_OF_MONTH_OPTIONS = Array.from({ length: 31 }, (_, i) => ({
  label: `${i + 1} 号`,
  value: i + 1
}))

const showInterval = computed(() => frequency.value === 'minute' || frequency.value === 'hour')

/** 构建器 → 表达式 */
function applyBuilder(): void {
  expression.value = buildCronExpression({
    frequency: frequency.value,
    interval: interval.value,
    minute: minute.value,
    hour: hour.value,
    weekdays: weekdays.value,
    dayOfMonth: dayOfMonth.value
  })
}

/* -------------------------------- 解析结果 -------------------------------- */
const validation = computed(() => validateCron(expression.value))
const description = computed(() => (validation.value.valid ? describeCron(expression.value) : ''))
const upcoming = computed(() =>
  validation.value.valid ? nextRuns(expression.value, 5) : []
)

function usePreset(expr: string): void {
  expression.value = expr
}

async function copy(value: string, label: string): Promise<void> {
  if (!value) return
  const ok = await copyText(value)
  if (ok) toast.success(`已复制${label}`)
  else toast.error('复制失败')
}
</script>

<template>
  <div class="cron-tool">
    <section class="cron-tool__block">
      <div class="cron-tool__block-head">
        <span class="cron-tool__block-title">
          <n-icon :size="15" :component="TimeOutline" />
          Cron 表达式
        </span>
        <n-button
          size="tiny"
          quaternary
          :disabled="!expression"
          @click="copy(expression, '表达式')"
        >
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
          复制
        </n-button>
      </div>
      <n-input
        v-model:value="expression"
        placeholder="分 时 日 月 周，例如 0 9 * * 1-5"
        spellcheck="false"
        aria-label="Cron 表达式"
      />
      <div class="cron-tool__status">
        <n-tag v-if="validation.valid" size="small" :bordered="false" type="success">
          <template #icon>
            <n-icon :size="13" :component="CheckmarkOutline" />
          </template>
          表达式合法
        </n-tag>
        <n-tag v-else size="small" :bordered="false" type="error">表达式不合法</n-tag>
        <span v-if="description" class="cron-tool__desc">{{ description }}</span>
      </div>
      <n-alert v-if="!validation.valid" type="error" :bordered="false" :title="validation.error" />
    </section>

    <section class="cron-tool__block">
      <div class="cron-tool__block-head">
        <span class="cron-tool__block-title">
          <n-icon :size="15" :component="ListOutline" />
          可视化生成
        </span>
        <n-button size="tiny" type="primary" secondary @click="applyBuilder">生成表达式</n-button>
      </div>
      <div class="cron-tool__grid">
        <label class="cron-tool__field">
          <span>频率</span>
          <n-select v-model:value="frequency" size="small" :options="FREQUENCY_OPTIONS" />
        </label>
        <label v-if="showInterval" class="cron-tool__field">
          <span>间隔</span>
          <n-input-number v-model:value="interval" size="small" :min="1" :max="59">
            <template #suffix>分钟/小时</template>
          </n-input-number>
        </label>
        <label class="cron-tool__field">
          <span>分钟</span>
          <n-select v-model:value="minute" size="small" :options="MINUTE_OPTIONS" />
        </label>
        <label class="cron-tool__field">
          <span>小时</span>
          <n-select v-model:value="hour" size="small" :options="HOUR_OPTIONS" />
        </label>
        <label v-if="frequency === 'monthly'" class="cron-tool__field">
          <span>每月第几天</span>
          <n-select v-model:value="dayOfMonth" size="small" :options="DAY_OF_MONTH_OPTIONS" />
        </label>
      </div>
      <div v-if="frequency === 'weekly'" class="cron-tool__field cron-tool__field--wide">
        <span>星期</span>
        <n-checkbox-group v-model:value="weekdays">
          <n-checkbox v-for="d in WEEKDAY_OPTIONS" :key="d.value" :value="d.value">
            {{ d.label }}
          </n-checkbox>
        </n-checkbox-group>
      </div>
    </section>

    <section class="cron-tool__block">
      <div class="cron-tool__block-head">
        <span class="cron-tool__block-title">常用模板</span>
      </div>
      <div class="cron-tool__presets">
        <n-button
          v-for="p in CRON_PRESETS"
          :key="p.expr"
          size="small"
          quaternary
          @click="usePreset(p.expr)"
        >
          {{ p.label }}
        </n-button>
      </div>
    </section>

    <section v-if="upcoming.length > 0" class="cron-tool__block">
      <div class="cron-tool__block-head">
        <span class="cron-tool__block-title">接下来 5 次执行</span>
      </div>
      <ol class="cron-tool__runs">
        <li v-for="(run, i) in upcoming" :key="run">
          <span class="cron-tool__run-index">{{ i + 1 }}</span>
          <code>{{ run }}</code>
        </li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.cron-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s4);
}

.cron-tool__block {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
}

.cron-tool__block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
}

.cron-tool__block-title {
  display: inline-flex;
  align-items: center;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-md);
  font-weight: 700;
  color: var(--qz-text);
}

.cron-tool__status {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.cron-tool__desc {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.cron-tool__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: var(--qz-s3);
}

.cron-tool__field {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.cron-tool__field--wide {
  margin-top: var(--qz-s3);
}

.cron-tool__presets {
  display: flex;
  flex-wrap: wrap;
  gap: var(--qz-s1);
}

.cron-tool__runs {
  margin: 0;
  padding-left: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
}

.cron-tool__runs li {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text);
}

.cron-tool__run-index {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: var(--qz-r-sm);
  background: var(--qz-surface-2);
  color: var(--qz-text-3);
  font-size: var(--qz-fs-xs);
}
</style>
