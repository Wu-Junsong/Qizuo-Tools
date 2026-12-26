<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { MSG } from '@qizuo/plugin-sdk'
import {
  CopyOutline,
  DownloadOutline,
  FolderOpenOutline,
  NAlert,
  NButton,
  NEmpty,
  NIcon,
  NInput,
  NRadioButton,
  NRadioGroup,
  NSwitch,
  NTabPane,
  NTabs,
  NTag,
  type InputInst
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import {
  formatJson,
  repairJson,
  unescapeText,
  type DuplicateKeyIssue,
  type JsonErrorLocation,
  type JsonFormatResult,
  type JsonIndent
} from '@shared/toolkit/json-tools'
import JsonTree from './JsonTree.vue'

/** 超过该字符数暂停实时格式化（长文本逐字解析会卡住渲染层） */
const LARGE_LIMIT = 2_000_000
/** 实时格式化防抖时间 */
const DEBOUNCE_MS = 300

const ctx = useToolContext()
const toast = useToastStore()

const input = ref('')
const output = ref('')
/** 解析结果（树状视图数据）；解析失败时为 undefined */
const parsed = ref<unknown>(undefined)
const error = ref('')
const errorLocation = ref<JsonErrorLocation | null>(null)
const duplicates = ref<DuplicateKeyIssue[]>([])
const bigIntCount = ref(0)
const indent = ref<JsonIndent>('2')
const live = ref(true)
const sortKeys = ref(false)
/** 压缩模式：实时格式化沿用上一次的操作意图 */
const minified = ref(false)
const viewMode = ref<'text' | 'tree'>('text')
const loading = ref(false)
const dragging = ref(false)
const notice = ref('')
const fileName = ref('')
const inputRef = ref<InputInst | null>(null)

const tooLarge = computed(() => input.value.length > LARGE_LIMIT)
const liveActive = computed(() => live.value && !tooLarge.value)
const charCount = computed(() => (input.value.length > 0 ? `${input.value.length} 字符` : ''))
const hasData = computed(() => output.value !== '' && parsed.value !== undefined)
const duplicateShown = computed(() => duplicates.value.slice(0, 5))
const duplicateRest = computed(() => Math.max(duplicates.value.length - 5, 0))
const exportName = computed(() => {
  const base = fileName.value.replace(/\.(json|jsonc|txt)$/i, '')
  return `${base || 'data'}.json`
})

let timer: number | undefined

function clearTimer(): void {
  if (timer !== undefined) {
    window.clearTimeout(timer)
    timer = undefined
  }
}

onBeforeUnmount(clearTimer)

function schedule(): void {
  clearTimer()
  if (!liveActive.value) return
  timer = window.setTimeout(() => {
    timer = undefined
    run()
  }, DEBOUNCE_MS)
}

function run(): void {
  applyResult(
    formatJson(input.value, {
      indent: indent.value,
      sortKeys: sortKeys.value,
      minify: minified.value
    })
  )
}

function applyResult(result: JsonFormatResult): void {
  duplicates.value = result.duplicates
  bigIntCount.value = result.bigIntCount
  if (result.error) {
    output.value = ''
    parsed.value = undefined
    error.value = result.error
    errorLocation.value = result.errorLocation
    viewMode.value = 'text'
    return
  }
  error.value = ''
  errorLocation.value = null
  output.value = result.output
  parsed.value = result.data
}

watch(input, () => {
  if (liveActive.value) schedule()
})

watch(live, (value) => {
  if (value && !tooLarge.value && input.value.trim()) run()
})

watch([indent, sortKeys], () => {
  if (!input.value.trim() || tooLarge.value) return
  run()
})

function format(minify: boolean): void {
  clearTimer()
  minified.value = minify
  notice.value = ''
  run()
}

function repair(): void {
  if (!input.value.trim()) {
    toast.info('请先粘贴 JSON 内容')
    return
  }
  const result = repairJson(input.value)
  if (result.count === 0) {
    notice.value = '未发现可自动修复的问题'
    return
  }
  input.value = result.text
  notice.value = `已修复 ${result.count} 处：${result.fixes.join('、')}`
  toast.success(`已修复 ${result.count} 处`)
  clearTimer()
  run()
}

function unescape(): void {
  if (!input.value.trim()) {
    toast.info('请先粘贴需要还原的内容')
    return
  }
  input.value = unescapeText(input.value)
  notice.value = '已还原转义字符'
}

async function copy(): Promise<void> {
  if (!output.value) return
  const ok = await copyText(output.value)
  if (ok) toast.success('已复制结果')
  else toast.error(MSG.COPY_FAILED)
}

async function copyPath(path: string): Promise<void> {
  const ok = await copyText(path)
  if (ok) toast.success(`已复制 ${path}`)
  else toast.error(MSG.COPY_FAILED)
}

/** 走系统对话框加载本地 JSON 文件 */
async function loadFile(): Promise<void> {
  loading.value = true
  try {
    const file = await ctx.file.openFile({
      filters: [{ name: 'JSON 文件', extensions: ['json', 'jsonc', 'txt'] }],
      multiple: false
    })
    if (!file) return
    applySource(file.name, new TextDecoder('utf-8').decode(file.data))
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '打开文件失败')
  } finally {
    loading.value = false
  }
}

function applySource(name: string, text: string): void {
  input.value = text
  fileName.value = name
  notice.value = ''
  // 实时格式化开启时交给输入监听做防抖，避免重复解析
  if (!liveActive.value && !tooLarge.value) run()
}

async function onDrop(event: DragEvent): Promise<void> {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (!file) return
  try {
    applySource(file.name, await file.text())
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '读取文件失败')
  }
}

async function exportFile(): Promise<void> {
  if (!output.value) return
  try {
    const saved = await ctx.file.saveFile({
      suggestedName: exportName.value,
      data: new TextEncoder().encode(output.value),
      mime: 'application/json',
      filters: [{ name: 'JSON 文件', extensions: ['json'] }]
    })
    if (saved) toast.success('已导出 JSON 文件')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '导出失败')
  }
}

/** 把输入框的光标定位到出错位置（顺带滚动到可见区域） */
function jumpToError(): void {
  const location = errorLocation.value
  const instance = inputRef.value
  const fromRef = instance?.textareaElRef
  // NInput 暴露的 textareaElRef 在运行时已被解包成元素，兜底再查一次 DOM
  const textarea =
    fromRef instanceof HTMLTextAreaElement
      ? fromRef
      : document.querySelector<HTMLTextAreaElement>('.json-tool__textarea textarea')
  if (!location || !textarea) return
  instance?.focus()
  textarea.focus()
  textarea.setSelectionRange(location.position, location.position)
  const lineHeight = Number.parseFloat(window.getComputedStyle(textarea).lineHeight) || 20
  textarea.scrollTop = Math.max(0, (location.line - 1) * lineHeight - textarea.clientHeight / 3)
}

function reset(): void {
  clearTimer()
  input.value = ''
  output.value = ''
  parsed.value = undefined
  error.value = ''
  errorLocation.value = null
  duplicates.value = []
  bigIntCount.value = 0
  notice.value = ''
  fileName.value = ''
}
</script>

<template>
  <div
    class="json-tool"
    :class="{ 'is-dragging': dragging }"
    @dragenter.prevent="dragging = true"
    @dragover.prevent="dragging = true"
    @dragleave.prevent="dragging = false"
    @drop.prevent="onDrop"
  >
    <div class="json-tool__bar">
      <div class="json-tool__actions">
        <n-button type="primary" size="small" @click="format(false)">格式化</n-button>
        <n-button size="small" @click="format(true)">压缩</n-button>
        <n-button size="small" @click="repair">智能修复</n-button>
        <n-button size="small" @click="unescape">去转义</n-button>
        <n-button size="small" :loading="loading" @click="loadFile">
          <template #icon>
            <n-icon :size="15" :component="FolderOpenOutline" />
          </template>
          加载文件
        </n-button>
        <n-button size="small" :disabled="!output" @click="exportFile">
          <template #icon>
            <n-icon :size="15" :component="DownloadOutline" />
          </template>
          导出
        </n-button>
        <n-button size="small" :disabled="!output" @click="copy">
          <template #icon>
            <n-icon :size="15" :component="CopyOutline" />
          </template>
          复制结果
        </n-button>
        <n-button size="small" quaternary @click="reset">清空</n-button>
      </div>
    </div>

    <div class="json-tool__options">
      <div class="json-tool__option">
        <span class="json-tool__option-label">缩进</span>
        <n-radio-group v-model:value="indent" size="small">
          <n-radio-button value="2">2 空格</n-radio-button>
          <n-radio-button value="4">4 空格</n-radio-button>
          <n-radio-button value="tab">Tab</n-radio-button>
        </n-radio-group>
      </div>
      <div class="json-tool__option">
        <n-switch v-model:value="live" size="small" />
        <span class="json-tool__option-label">实时格式化</span>
      </div>
      <div class="json-tool__option">
        <n-switch v-model:value="sortKeys" size="small" />
        <span class="json-tool__option-label">键名 A-Z 排序</span>
      </div>
      <span class="qz-hint json-tool__count">{{ charCount }}</span>
    </div>

    <n-alert
      v-if="tooLarge"
      type="warning"
      :bordered="false"
      title="内容较大，已暂停实时格式化，请手动点格式化"
    />

    <div class="json-tool__panes">
      <div class="json-tool__pane">
        <span class="json-tool__label">
          输入
          <span v-if="fileName" class="json-tool__file">{{ fileName }}</span>
        </span>
        <n-input
          ref="inputRef"
          v-model:value="input"
          class="json-tool__textarea"
          type="textarea"
          :autosize="{ minRows: 12, maxRows: 24 }"
          spellcheck="false"
          placeholder='粘贴 JSON，例如 {"name":"Qizuo","tools":[1,2,3]}，也可以直接把 .json 文件拖进来'
          aria-label="JSON 输入"
        />
      </div>
      <div class="json-tool__pane">
        <n-tabs v-model:value="viewMode" type="segment" size="small" animated>
          <n-tab-pane name="text" tab="文本">
            <n-input
              :value="output"
              class="json-tool__textarea"
              type="textarea"
              readonly
              :autosize="{ minRows: 12, maxRows: 24 }"
              spellcheck="false"
              placeholder="格式化或压缩后的结果会显示在这里"
              aria-label="JSON 结果"
            />
          </n-tab-pane>
          <n-tab-pane name="tree" tab="树">
            <json-tree v-if="hasData" :value="parsed" @pick="copyPath" />
            <n-empty v-else description="格式化成功后在这里查看树状结构" size="small" />
          </n-tab-pane>
        </n-tabs>
      </div>
    </div>

    <div v-if="notice" class="json-tool__notice">
      <n-tag size="small" :bordered="false" type="success">{{ notice }}</n-tag>
    </div>

    <div v-if="bigIntCount > 0 || duplicates.length > 0" class="json-tool__tips">
      <n-tag v-if="bigIntCount > 0" size="small" :bordered="false" type="info">
        已保护 {{ bigIntCount }} 个超长整数（保留原始精度）
      </n-tag>
      <n-tag
        v-for="issue in duplicateShown"
        :key="issue.path"
        size="small"
        :bordered="false"
        type="warning"
      >
        重复键 {{ issue.key }}：{{ issue.path }}（{{ issue.count }} 次）
      </n-tag>
      <n-tag v-if="duplicateRest > 0" size="small" :bordered="false" type="warning">
        还有 {{ duplicateRest }} 处重复键
      </n-tag>
    </div>

    <n-alert v-if="error" type="error" :bordered="false" title="JSON 格式有误">
      <div class="json-tool__error">
        <span class="json-tool__error-msg">{{ error }}</span>
        <div v-if="errorLocation" class="json-tool__error-foot">
          <n-tag size="small" type="error" :bordered="false">
            第 {{ errorLocation.line }} 行第 {{ errorLocation.column }} 列
          </n-tag>
          <n-button size="tiny" type="primary" quaternary @click="jumpToError">跳转</n-button>
        </div>
      </div>
    </n-alert>

    <div v-if="dragging" class="json-tool__drop">
      <n-icon :size="40" :component="FolderOpenOutline" />
      <span>松开即可读取该 JSON 文件</span>
    </div>
  </div>
</template>

<style scoped>
.json-tool {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.json-tool.is-dragging {
  outline: 2px dashed var(--qz-primary);
  outline-offset: 4px;
  border-radius: var(--qz-r-sm);
}

.json-tool__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s3);
}

.json-tool__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--qz-s2);
}

.json-tool__options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--qz-s4);
}

.json-tool__option {
  display: inline-flex;
  align-items: center;
  gap: var(--qz-s2);
}

.json-tool__option-label {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.json-tool__count {
  margin-left: auto;
}

.json-tool__panes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--qz-s3);
}

.json-tool__pane {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.json-tool__label {
  display: inline-flex;
  align-items: center;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
  font-weight: 600;
}

.json-tool__file {
  font-weight: 400;
  color: var(--qz-text-3);
  word-break: break-all;
}

.json-tool__textarea :deep(textarea) {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-md);
  line-height: 1.55;
}

.json-tool__notice {
  display: flex;
}

.json-tool__tips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--qz-s2);
}

.json-tool__error {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
}

.json-tool__error-msg {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  word-break: break-all;
}

.json-tool__error-foot {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.json-tool__drop {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--qz-s2);
  border-radius: var(--qz-r-sm);
  background: var(--qz-primary-weak);
  color: var(--qz-primary);
  font-size: var(--qz-fs-md);
  pointer-events: none;
}

@media (max-width: 900px) {
  .json-tool__panes {
    grid-template-columns: 1fr;
  }
}
</style>
