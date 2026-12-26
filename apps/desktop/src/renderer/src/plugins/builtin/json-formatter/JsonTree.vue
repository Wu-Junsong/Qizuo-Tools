<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronForwardOutline, NIcon, NInput, NTag, SearchOutline } from '@qizuo/ui'
import { jsonPathOfIndex, jsonPathOfKey } from '@shared/toolkit/json-tools'

/** 单次最多渲染的节点数，避免大文件把 DOM 撑爆 */
const MAX_ROWS = 500
/** 搜索时最多扫描的节点数 */
const MAX_SCAN = 5000

const props = defineProps<{ value: unknown }>()
const emit = defineEmits<{ pick: [path: string] }>()

/** 已展开的节点路径（默认展开根节点） */
const expanded = ref<Set<string>>(new Set(['$']))
const keyword = ref('')

type ValueKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null'

interface TreeRow {
  /** JSONPath */
  path: string
  /** 显示用键名：根为 $，数组元素为 [i] */
  label: string
  depth: number
  kind: ValueKind
  /** 子节点数量 */
  size: number
  /** 容器是否已展开 */
  open: boolean
  /** 值预览 */
  preview: string
  value: unknown
}

const KIND_LABEL: Record<ValueKind, string> = {
  object: '对象',
  array: '数组',
  string: '字符串',
  number: '数字',
  boolean: '布尔',
  null: '空值'
}

const KIND_TAG: Record<ValueKind, 'default' | 'success' | 'info' | 'warning'> = {
  object: 'info',
  array: 'info',
  string: 'success',
  number: 'warning',
  boolean: 'default',
  null: 'default'
}

function kindOf(value: unknown): ValueKind {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'object') return 'object'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  return 'string'
}

function previewOf(value: unknown, kind: ValueKind, size: number): string {
  if (kind === 'object') return `{${size} 个键}`
  if (kind === 'array') return `[${size} 项]`
  if (kind === 'string') {
    const text = String(value)
    return text.length > 80 ? `${text.slice(0, 80)}…` : text
  }
  return String(value)
}

function rowOf(value: unknown, path: string, label: string, depth: number): TreeRow {
  const kind = kindOf(value)
  const isContainer = kind === 'object' || kind === 'array'
  const size = isContainer
    ? kind === 'array'
      ? (value as unknown[]).length
      : Object.keys(value as Record<string, unknown>).length
    : 0
  return {
    path,
    label,
    depth,
    kind,
    size,
    open: isContainer && expanded.value.has(path),
    preview: previewOf(value, kind, size),
    value
  }
}

function childrenOf(row: TreeRow): TreeRow[] {
  if (row.kind === 'array') {
    return (row.value as unknown[]).map((item, index) =>
      rowOf(item, jsonPathOfIndex(row.path, index), `[${index}]`, row.depth + 1)
    )
  }
  if (row.kind === 'object') {
    return Object.entries(row.value as Record<string, unknown>).map(([key, child]) =>
      rowOf(child, jsonPathOfKey(row.path, key), key, row.depth + 1)
    )
  }
  return []
}

/** 按展开状态铺平可见节点 */
function walkVisible(row: TreeRow, out: TreeRow[]): void {
  if (out.length >= MAX_ROWS) return
  out.push(row)
  if (!row.open) return
  for (const child of childrenOf(row)) walkVisible(child, out)
}

/** 铺平全部节点（搜索用） */
function walkAll(row: TreeRow, out: TreeRow[]): void {
  if (out.length >= MAX_SCAN) return
  out.push(row)
  if (row.kind !== 'object' && row.kind !== 'array') return
  for (const child of childrenOf(row)) walkAll(child, out)
}

const searching = computed(() => keyword.value.trim() !== '')

const rows = computed<TreeRow[]>(() => {
  const root = rowOf(props.value, '$', '$', 0)
  if (!searching.value) {
    const visible: TreeRow[] = []
    walkVisible(root, visible)
    return visible
  }
  const all: TreeRow[] = []
  walkAll(root, all)
  const needle = keyword.value.trim().toLowerCase()
  return all
    .filter(
      (row) =>
        row.label.toLowerCase().includes(needle) || row.preview.toLowerCase().includes(needle)
    )
    .slice(0, MAX_ROWS)
})

const hint = computed(() => {
  if (searching.value) return `${rows.value.length} 个匹配节点`
  if (rows.value.length >= MAX_ROWS) return `节点过多，仅显示前 ${MAX_ROWS} 个`
  return '点击节点复制 JSONPath'
})

function isContainer(row: TreeRow): boolean {
  return row.kind === 'object' || row.kind === 'array'
}

function toggle(row: TreeRow): void {
  if (!isContainer(row)) return
  const next = new Set(expanded.value)
  if (next.has(row.path)) next.delete(row.path)
  else next.add(row.path)
  expanded.value = next
}
</script>

<template>
  <div class="json-tree">
    <div class="json-tree__bar">
      <n-input
        v-model:value="keyword"
        size="small"
        clearable
        placeholder="搜索键名或值"
        aria-label="搜索树节点"
      >
        <template #prefix>
          <n-icon :size="14" :component="SearchOutline" />
        </template>
      </n-input>
      <span class="qz-hint json-tree__hint">{{ hint }}</span>
    </div>

    <div class="json-tree__body">
      <div
        v-for="row in rows"
        :key="row.path"
        class="json-tree__row"
        :style="{ paddingLeft: `${row.depth * 14 + 4}px` }"
        :title="`点击复制 ${row.path}`"
        @click="emit('pick', row.path)"
      >
        <button
          v-if="isContainer(row) && !searching"
          type="button"
          class="json-tree__toggle"
          :aria-label="row.open ? '折叠' : '展开'"
          @click.stop="toggle(row)"
        >
          <n-icon
            :size="12"
            :component="ChevronForwardOutline"
            class="json-tree__chevron"
            :class="{ 'is-open': row.open }"
          />
        </button>
        <span v-else class="json-tree__pad" />
        <span class="json-tree__key">{{ row.label }}</span>
        <n-tag size="tiny" :bordered="false" :type="KIND_TAG[row.kind]">
          {{ KIND_LABEL[row.kind] }}
        </n-tag>
        <span class="json-tree__value" :class="`json-tree__value--${row.kind}`">
          {{ row.preview }}
        </span>
        <span v-if="searching" class="json-tree__path">{{ row.path }}</span>
      </div>
      <p v-if="rows.length === 0" class="qz-hint json-tree__empty">没有匹配的节点</p>
    </div>
  </div>
</template>

<style scoped>
.json-tree {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  min-width: 0;
}

.json-tree__bar {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.json-tree__hint {
  flex: none;
  white-space: nowrap;
}

.json-tree__body {
  max-height: 420px;
  overflow: auto;
  padding: var(--qz-s2) 0;
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-sm);
  background: var(--qz-surface-2);
}

.json-tree__row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: var(--qz-s2);
  min-height: 24px;
  cursor: pointer;
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  line-height: 1.5;
}

.json-tree__row:hover {
  background: var(--qz-primary-weak);
}

.json-tree__toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--qz-text-2);
  cursor: pointer;
}

.json-tree__chevron {
  transition: transform 0.15s ease;
}

.json-tree__chevron.is-open {
  transform: rotate(90deg);
}

.json-tree__pad {
  display: inline-block;
  width: 16px;
}

.json-tree__key {
  color: var(--qz-text);
  font-weight: 600;
  word-break: break-all;
}

.json-tree__value {
  color: var(--qz-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.json-tree__value--string {
  color: var(--qz-success);
}

.json-tree__value--number {
  color: var(--qz-warning);
}

.json-tree__value--null,
.json-tree__value--boolean {
  color: var(--qz-text-3);
}

.json-tree__path {
  margin-left: auto;
  padding-left: var(--qz-s2);
  color: var(--qz-text-3);
  font-size: var(--qz-fs-xs);
  white-space: nowrap;
}

.json-tree__empty {
  padding: var(--qz-s2) var(--qz-s3);
}
</style>
