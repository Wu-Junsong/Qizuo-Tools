<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CheckmarkOutline,
  FolderOpenOutline,
  NAlert,
  NButton,
  NCheckbox,
  NEmpty,
  NIcon,
  NInput,
  NInputNumber,
  NSelect,
  NSwitch,
  NTag
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import {
  DEFAULT_RENAME_RULE,
  detectConflicts,
  detectExisting,
  previewRename,
  type CaseMode,
  type RenameRule
} from '@shared/toolkit/rename'

const ctx = useToolContext()
const toast = useToastStore()

interface Entry {
  name: string
  path: string
  selected: boolean
}

const dirPath = ref('')
const dirName = ref('')
const entries = ref<Entry[]>([])
const loading = ref(false)
const running = ref(false)
const error = ref('')
const rule = ref<RenameRule>({ ...DEFAULT_RENAME_RULE, numbering: { ...DEFAULT_RENAME_RULE.numbering } })

const CASE_OPTIONS = [
  { label: '不改变', value: 'none' },
  { label: '全部小写', value: 'lower' },
  { label: '全部大写', value: 'upper' }
]

const POSITION_OPTIONS = [
  { label: '序号在前', value: 'prefix' },
  { label: '序号在后', value: 'suffix' }
]

/** 预览：序号按「已勾选文件」在列表中的顺序连续编号 */
const previews = computed(() => {
  const selectedIndexes = entries.value
    .map((e, i) => (e.selected ? i : -1))
    .filter((i) => i >= 0)
  return entries.value.map((entry, i) => {
    if (!entry.selected) {
      return { ...entry, next: entry.name, changed: false, message: '' }
    }
    const order = selectedIndexes.indexOf(i)
    const p = previewRename(entry.name, rule.value, order)
    return { ...entry, next: p.next, changed: p.changed, message: p.error }
  })
})

const changedCount = computed(() => previews.value.filter((p) => p.selected && p.changed).length)

const conflictNames = computed(() => {
  const items = previews.value
    .filter((p) => p.selected && p.changed)
    .map((p) => ({ original: p.name, next: p.next }))
  const map = detectConflicts(items)
  const used = detectExisting(
    items,
    entries.value.map((e) => e.name)
  )
  const all = new Set<string>()
  for (const name of map.keys()) all.add(name)
  for (const name of used) all.add(name)
  return all
})

async function chooseFolder(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const dir = await ctx.file.openDirectory()
    if (!dir) return
    dirPath.value = dir.path
    dirName.value = dir.name
    const list = await ctx.file.listDirectory({ path: dir.path, limit: 5000 })
    entries.value = list
      .filter((e) => !e.isDirectory)
      .map((e) => ({ name: e.name, path: e.path, selected: false }))
    if (entries.value.length === 0) {
      toast.info('该文件夹下没有文件')
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '读取文件夹失败'
  } finally {
    loading.value = false
  }
}

function selectAll(): void {
  const all = entries.value.every((e) => e.selected)
  for (const e of entries.value) e.selected = !all
}

function applyToAll(): void {
  for (const e of entries.value) e.selected = true
}

function onCaseChange(value: CaseMode): void {
  rule.value.caseMode = value
}

async function run(): Promise<void> {
  const targets = previews.value.filter((p) => p.selected && p.changed && !p.message)
  if (targets.length === 0) {
    toast.info('没有需要重命名的文件')
    return
  }
  if (conflictNames.value.size > 0) {
    error.value = `存在重名冲突：${[...conflictNames.value].join('、')}，请调整规则后重试`
    return
  }
  running.value = true
  error.value = ''
  let ok = 0
  const failed: string[] = []
  for (const target of targets) {
    try {
      await ctx.file.rename({ path: target.path, newName: target.next })
      ok++
    } catch (err) {
      failed.push(`${target.name} → ${target.next}：${err instanceof Error ? err.message : '失败'}`)
    }
  }
  running.value = false
  if (failed.length > 0) {
    error.value = `成功 ${ok} 个，失败 ${failed.length} 个\n${failed.slice(0, 5).join('\n')}`
    toast.error(`重命名部分失败（${failed.length} 个）`)
  } else {
    toast.success(`已重命名 ${ok} 个文件`)
  }
  await chooseFolder()
}
</script>

<template>
  <div class="rename-tool">
    <section class="rename-tool__block">
      <div class="rename-tool__folder">
        <n-button type="primary" secondary :loading="loading" @click="chooseFolder">
          <template #icon>
            <n-icon :size="15" :component="FolderOpenOutline" />
          </template>
          选择文件夹
        </n-button>
        <span v-if="dirPath" class="rename-tool__dir" :title="dirPath">{{ dirName }}（{{ dirPath }}）</span>
        <span v-else class="rename-tool__dir rename-tool__dir--muted">尚未选择文件夹</span>
      </div>
    </section>

    <section class="rename-tool__block">
      <div class="rename-tool__block-head">
        <span class="rename-tool__block-title">重命名规则</span>
      </div>
      <div class="rename-tool__grid">
        <label class="rename-tool__field rename-tool__field--wide">
          <span>查找</span>
          <n-input v-model:value="rule.find" size="small" placeholder="要替换的文本" />
        </label>
        <label class="rename-tool__field rename-tool__field--wide">
          <span>替换为</span>
          <n-input v-model:value="rule.replace" size="small" placeholder="替换后的文本（正则支持 $1）" />
        </label>
        <label class="rename-tool__field rename-tool__field--inline">
          <span>正则</span>
          <n-switch v-model:value="rule.useRegex" size="small" />
        </label>
        <label class="rename-tool__field">
          <span>大小写</span>
          <n-select
            :value="rule.caseMode"
            size="small"
            :options="CASE_OPTIONS"
            @update:value="(v: CaseMode) => onCaseChange(v)"
          />
        </label>
        <label class="rename-tool__field">
          <span>固定前缀</span>
          <n-input v-model:value="rule.prefix" size="small" placeholder="可选" />
        </label>
        <label class="rename-tool__field">
          <span>固定后缀</span>
          <n-input v-model:value="rule.suffix" size="small" placeholder="可选" />
        </label>
        <label class="rename-tool__field rename-tool__field--inline">
          <span>加序号</span>
          <n-switch v-model:value="rule.numbering.enabled" size="small" />
        </label>
        <label class="rename-tool__field">
          <span>起始 / 步长</span>
          <div class="rename-tool__inline">
            <n-input-number v-model:value="rule.numbering.start" size="small" :min="0" />
            <n-input-number v-model:value="rule.numbering.step" size="small" :min="1" />
          </div>
        </label>
        <label class="rename-tool__field">
          <span>序号位数</span>
          <n-input-number v-model:value="rule.numbering.digits" size="small" :min="1" :max="8" />
        </label>
        <label class="rename-tool__field">
          <span>序号位置</span>
          <n-select v-model:value="rule.numbering.position" size="small" :options="POSITION_OPTIONS" />
        </label>
      </div>
    </section>

    <n-alert v-if="error" type="error" :bordered="false" :title="error" />

    <section v-if="entries.length > 0" class="rename-tool__block">
      <div class="rename-tool__block-head">
        <span class="rename-tool__block-title">
          文件列表
          <n-tag size="small" :bordered="false" type="info">
            已选 {{ entries.filter((e) => e.selected).length }} / {{ entries.length }}
          </n-tag>
          <n-tag v-if="changedCount > 0" size="small" :bordered="false" type="warning">
            将改名 {{ changedCount }} 个
          </n-tag>
        </span>
        <div class="rename-tool__head-actions">
          <n-button size="tiny" quaternary @click="selectAll">全选 / 取消</n-button>
          <n-button size="tiny" quaternary @click="applyToAll">全选待改名</n-button>
        </div>
      </div>

      <div class="rename-tool__list">
        <div v-for="item in previews" :key="item.path" class="rename-tool__row">
          <n-checkbox v-model:checked="item.selected" />
          <span class="rename-tool__name" :title="item.name">{{ item.name }}</span>
          <n-icon :size="14" :component="CheckmarkOutline" class="rename-tool__arrow" />
          <span
            class="rename-tool__next"
            :class="{
              'is-conflict': conflictNames.has(item.next),
              'is-same': !item.changed
            }"
            :title="item.message"
          >
            {{ item.next }}
          </span>
          <n-tag v-if="item.message" size="tiny" :bordered="false" type="error">
            {{ item.message }}
          </n-tag>
          <n-tag v-else-if="conflictNames.has(item.next)" size="tiny" :bordered="false" type="error">
            重名冲突
          </n-tag>
        </div>
      </div>

      <div class="rename-tool__footer">
        <n-button type="primary" :loading="running" @click="run">执行重命名</n-button>
      </div>
    </section>

    <n-empty v-else class="rename-tool__empty" description="选择一个文件夹开始批量重命名" />
  </div>
</template>

<style scoped>
.rename-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s4);
}

.rename-tool__block {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
}

.rename-tool__block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
}

.rename-tool__block-title {
  display: inline-flex;
  align-items: center;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-md);
  font-weight: 700;
  color: var(--qz-text);
}

.rename-tool__head-actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s1);
}

.rename-tool__folder {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.rename-tool__dir {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
  word-break: break-all;
}

.rename-tool__dir--muted {
  color: var(--qz-text-3);
}

.rename-tool__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: var(--qz-s3);
}

.rename-tool__field {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.rename-tool__field--wide {
  grid-column: span 2;
}

.rename-tool__field--inline {
  justify-content: space-between;
}

.rename-tool__inline {
  display: flex;
  align-items: center;
  gap: var(--qz-s1);
}

.rename-tool__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 420px;
  overflow: auto;
  padding: var(--qz-s2);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.rename-tool__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  padding: 3px 4px;
  border-radius: var(--qz-r-sm);
  font-size: var(--qz-fs-sm);
}

.rename-tool__row:hover {
  background: var(--qz-surface-2);
}

.rename-tool__name {
  flex: 1 1 40%;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--qz-text-2);
}

.rename-tool__arrow {
  flex: none;
  color: var(--qz-text-3);
}

.rename-tool__next {
  flex: 1 1 40%;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--qz-mono);
  color: var(--qz-primary);
}

.rename-tool__next.is-same {
  color: var(--qz-text-3);
}

.rename-tool__next.is-conflict {
  color: var(--qz-error);
  font-weight: 700;
}

.rename-tool__footer {
  display: flex;
  justify-content: flex-end;
}

.rename-tool__empty {
  margin-top: var(--qz-s4);
}
</style>
