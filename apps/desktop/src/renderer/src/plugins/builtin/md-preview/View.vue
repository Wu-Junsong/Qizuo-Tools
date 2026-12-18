<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  CloudUploadOutline,
  CopyOutline,
  DocumentTextOutline,
  NAlert,
  NButton,
  NEmpty,
  NIcon,
  NInput,
  NRadioButton,
  NRadioGroup,
  NTag,
  SaveOutline
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import { renderMarkdown, type MarkdownResult } from './markdown'

type ViewMode = 'preview' | 'edit' | 'split'

const ctx = useToolContext()
const toast = useToastStore()

const fileName = ref('')
/** 打开的文件绝对路径；拖拽 / 粘贴的内容没有路径，只能「另存为」 */
const filePath = ref('')
/** 磁盘上的基线内容，用于判断是否有未保存修改 */
const baseline = ref('')
/** 编辑缓冲 */
const draft = ref('')
/** 渲染输入（带防抖，避免大文档逐字渲染卡顿） */
const renderInput = ref('')
const docOpen = ref(false)
const error = ref('')
const loading = ref(false)
const saving = ref(false)
const dragActive = ref(false)
const mode = ref<ViewMode>('preview')
const previewPane = ref<HTMLElement | null>(null)
const editorPane = ref<HTMLTextAreaElement | null>(null)

const MD_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd', 'txt']

const MODE_OPTIONS = [
  { label: '预览', value: 'preview' },
  { label: '编辑', value: 'edit' },
  { label: '分栏', value: 'split' }
]
const result = computed<MarkdownResult>(
  () => renderMarkdown(renderInput.value, fileName.value || '未命名文档')
)

const dirty = computed(() => draft.value !== baseline.value)

const stats = computed(() => {
  const r = result.value
  if (!r) return ''
  return `${r.words} 字 · ${r.lines} 行 · ${r.chars} 字符`
})

const outlineItems = computed(() => result.value.headings)

let renderTimer: number | undefined
watch(
  draft,
  (value) => {
    if (renderTimer !== undefined) window.clearTimeout(renderTimer)
    renderTimer = window.setTimeout(() => {
      renderInput.value = value
    }, 120)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (renderTimer !== undefined) window.clearTimeout(renderTimer)
  window.removeEventListener('keydown', onKeydown)
})

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

function onKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void save()
  }
}

function decodeName(name: string): string {
  // 拖拽得到的文件名可能是 GBK 乱码，尝试用 latin1 → utf-8 纠正一次
  if (!/[�]/.test(name)) return name
  try {
    const bytes = new Uint8Array([...name].map((c) => c.charCodeAt(0) & 0xff))
    const fixed = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    return fixed.includes('�') ? name : fixed
  } catch {
    return name
  }
}

function isMarkdown(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return MD_EXTENSIONS.includes(ext)
}

function applySource(name: string, text: string, path = ''): void {
  fileName.value = decodeName(name)
  filePath.value = path
  baseline.value = text
  draft.value = text
  renderInput.value = text
  docOpen.value = true
  error.value = ''
}

async function openViaDialog(): Promise<void> {
  loading.value = true
  try {
    const file = await ctx.file.openFile({
      filters: [{ name: 'Markdown', extensions: MD_EXTENSIONS }],
      multiple: false
    })
    if (!file) return
    const text = new TextDecoder('utf-8').decode(file.data)
    applySource(file.name, text, file.path)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '打开文件失败'
    toast.error(error.value)
  } finally {
    loading.value = false
  }
}

async function onDrop(event: DragEvent): Promise<void> {
  dragActive.value = false
  const files = event.dataTransfer?.files
  if (!files || files.length === 0) return
  const file = files[0]
  if (!file) return
  if (!isMarkdown(file.name)) {
    error.value = `只支持 Markdown 文件（.md / .markdown / .txt），当前是 .${file.name.split('.').pop() ?? ''}`
    return
  }
  try {
    const text = await file.text()
    // 拖拽进来的文件没有真实路径，保存时只能「另存为」
    applySource(file.name, text, '')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '读取文件失败'
  }
}

async function copySource(): Promise<void> {
  if (!draft.value) return
  const ok = await copyText(draft.value)
  if (ok) toast.success('已复制 Markdown 原文')
  else toast.error('复制失败')
}

async function save(): Promise<void> {
  if (!docOpen.value) return
  if (!dirty.value) {
    toast.info('没有需要保存的修改')
    return
  }
  saving.value = true
  try {
    if (!filePath.value) {
      await saveAs()
      return
    }
    await ctx.file.writeFile({
      path: filePath.value,
      data: new TextEncoder().encode(draft.value)
    })
    baseline.value = draft.value
    toast.success('已保存到原文件')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败'
    toast.error(error.value)
  } finally {
    saving.value = false
  }
}

async function saveAs(): Promise<void> {
  saving.value = true
  try {
    const saved = await ctx.file.saveFile({
      suggestedName: fileName.value || 'document.md',
      data: new TextEncoder().encode(draft.value),
      filters: [{ name: 'Markdown', extensions: MD_EXTENSIONS }]
    })
    if (!saved) return
    filePath.value = saved
    baseline.value = draft.value
    toast.success('已另存为新文件')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败'
    toast.error(error.value)
  } finally {
    saving.value = false
  }
}

function close(): void {
  fileName.value = ''
  filePath.value = ''
  baseline.value = ''
  draft.value = ''
  renderInput.value = ''
  docOpen.value = false
  error.value = ''
  mode.value = 'preview'
}

function scrollToHeading(id: string): void {
  const pane = previewPane.value
  if (!pane) return
  const target = pane.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
  if (!target) return
  pane.scrollTo({ top: Math.max(0, target.offsetTop - 12), behavior: 'smooth' })
}

/** 大纲点击：编辑模式下先切到分栏，右侧没有预览时也能定位 */
function gotoHeading(id: string): void {
  if (mode.value === 'edit') mode.value = 'split'
  scrollToHeading(id)
}

/** 切到编辑模式时把焦点交给源码编辑区 */
function onModeChange(next: ViewMode): void {
  mode.value = next
  if (next === 'edit') {
    window.setTimeout(() => editorPane.value?.focus(), 0)
  }
}
</script>

<template>
  <div
    class="md-tool"
    :class="{ 'is-dragging': dragActive }"
    @dragenter.prevent="dragActive = true"
    @dragover.prevent="dragActive = true"
    @dragleave.prevent="dragActive = false"
    @drop.prevent="onDrop"
  >
    <!-- 空状态：拖拽区 -->
    <div v-if="!docOpen" class="md-tool__drop">
      <n-icon :size="46" :component="CloudUploadOutline" class="md-tool__drop-icon" />
      <h2 class="md-tool__drop-title">把 Markdown 文件拖到这里</h2>
      <p class="md-tool__drop-sub">支持 .md / .markdown / .txt，也可以直接粘贴文本</p>
      <div class="md-tool__drop-actions">
        <n-button type="primary" :loading="loading" @click="openViaDialog">选择文件</n-button>
      </div>
      <n-input
        :value="draft"
        type="textarea"
        class="md-tool__paste"
        :autosize="{ minRows: 6, maxRows: 12 }"
        spellcheck="false"
        placeholder="或者直接把 Markdown 文本粘贴到这里，回车即渲染"
        aria-label="Markdown 文本"
        @update:value="
          (v: string) => {
            draft = v
            if (!docOpen && v) applySource('粘贴内容.md', v)
          }
        "
      />
    </div>

    <!-- 文档状态 -->
    <template v-else>
      <header class="md-tool__bar">
        <div class="md-tool__meta">
          <n-icon :size="18" :component="DocumentTextOutline" />
          <span class="md-tool__name" :title="filePath || fileName">{{ fileName }}</span>
          <n-tag v-if="dirty" size="small" :bordered="false" type="warning">未保存</n-tag>
          <n-tag size="small" :bordered="false" type="info">{{ stats }}</n-tag>
        </div>
        <div class="md-tool__actions">
          <n-radio-group
            v-model:value="mode"
            size="small"
            class="md-tool__modes"
            @update:value="(v: ViewMode) => onModeChange(v)"
          >
            <n-radio-button v-for="opt in MODE_OPTIONS" :key="opt.value" :value="opt.value">
              {{ opt.label }}
            </n-radio-button>
          </n-radio-group>
          <n-button
            size="small"
            type="primary"
            quaternary
            :disabled="!dirty"
            :loading="saving"
            @click="save"
          >
            <template #icon>
              <n-icon :size="15" :component="SaveOutline" />
            </template>
            保存
          </n-button>
          <n-button size="small" quaternary @click="saveAs">另存为</n-button>
          <n-button size="small" quaternary @click="copySource">
            <template #icon>
              <n-icon :size="15" :component="CopyOutline" />
            </template>
            复制原文
          </n-button>
          <n-button size="small" quaternary @click="openViaDialog">换一个</n-button>
          <n-button size="small" quaternary @click="close">关闭</n-button>
        </div>
      </header>

      <div class="md-tool__body">
        <aside v-if="outlineItems.length > 0" class="md-tool__outline">
          <span class="md-tool__outline-title">大纲</span>
          <ul>
            <li
              v-for="h in outlineItems"
              :key="h.id"
              :style="{ paddingLeft: `${(h.level - 1) * 10}px` }"
            >
              <button type="button" class="md-tool__outline-item" @click="gotoHeading(h.id)">
                {{ h.text }}
              </button>
            </li>
          </ul>
        </aside>

        <div class="md-tool__panes">
          <section v-if="mode !== 'preview'" class="md-tool__pane md-tool__pane--editor">
            <textarea
              ref="editorPane"
              v-model="draft"
              class="md-tool__editor"
              spellcheck="false"
              aria-label="Markdown 源码编辑区"
            />
          </section>

          <section
            v-if="mode !== 'edit'"
            ref="previewPane"
            class="md-tool__pane md-tool__pane--preview"
          >
            <article class="md-tool__preview" v-html="result.html" />
          </section>
        </div>
      </div>
    </template>

    <n-alert v-if="error" type="error" :bordered="false" :title="error" class="md-tool__error" />
    <n-empty v-if="!docOpen && error" description="无法读取该文件" />
  </div>
</template>

<style scoped>
.md-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
  height: 100%;
  min-height: 0;
}

.md-tool.is-dragging {
  outline: 2px dashed var(--qz-primary);
  outline-offset: 4px;
  border-radius: var(--qz-r-md);
}

.md-tool__drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--qz-s2);
  flex: 1;
  padding: var(--qz-s6) var(--qz-s4);
  border: 1px dashed var(--qz-border-strong);
  border-radius: var(--qz-r-lg);
  background: var(--qz-surface);
  text-align: center;
}

.md-tool__drop-icon {
  color: var(--qz-primary);
}

.md-tool__drop-title {
  margin: 0;
  font-size: var(--qz-fs-xl);
  font-weight: 700;
}

.md-tool__drop-sub {
  margin: 0;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}

.md-tool__drop-actions {
  margin-top: var(--qz-s2);
}

.md-tool__paste {
  width: 100%;
  margin-top: var(--qz-s4);
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
}

.md-tool__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s3);
  flex-wrap: wrap;
  flex: none;
}

.md-tool__meta {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  min-width: 0;
  color: var(--qz-text-2);
}

.md-tool__name {
  font-weight: 700;
  color: var(--qz-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
}

.md-tool__actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

/*
 * 主体：左侧大纲、右侧内容各自独立滚动（不依赖页面滚动）。
 * min-height: 0 是关键 —— 否则 flex 子项会被内容撑高，滚动条跑到整页上。
 */
.md-tool__body {
  display: flex;
  gap: var(--qz-s4);
  align-items: stretch;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.md-tool__outline {
  flex: none;
  width: 200px;
  max-width: 240px;
  min-height: 0;
  overflow: auto;
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.md-tool__outline-title {
  display: block;
  margin-bottom: var(--qz-s2);
  font-size: var(--qz-fs-xs);
  font-weight: 700;
  color: var(--qz-text-3);
  letter-spacing: 0.08em;
}

.md-tool__outline ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.md-tool__outline-item {
  display: block;
  width: 100%;
  padding: 3px 4px;
  border: none;
  border-radius: var(--qz-r-sm);
  background: transparent;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-sm);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.md-tool__outline-item:hover {
  background: var(--qz-surface-2);
  color: var(--qz-primary);
}

/* 右侧工作区：编辑区与预览区各自独立滚动 */
.md-tool__panes {
  display: flex;
  gap: var(--qz-s4);
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.md-tool__pane {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: var(--qz-s4);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.md-tool__pane--editor {
  position: relative;
  display: flex;
  padding: var(--qz-s3);
}

.md-tool__pane--preview {
  position: relative;
}

.md-tool__editor {
  flex: 1;
  width: 100%;
  min-height: 100%;
  resize: none;
  border: none;
  outline: none;
  padding: var(--qz-s2);
  background: transparent;
  color: var(--qz-text);
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.md-tool__preview {
  font-size: var(--qz-fs-lg);
  line-height: 1.75;
  color: var(--qz-text);
  word-break: break-word;
}

.md-tool__preview :deep(h1),
.md-tool__preview :deep(h2),
.md-tool__preview :deep(h3),
.md-tool__preview :deep(h4) {
  margin: 1.4em 0 0.6em;
  line-height: 1.3;
  font-weight: 700;
}

.md-tool__preview :deep(h1) {
  font-size: 1.8em;
  padding-bottom: 0.3em;
  border-bottom: 1px solid var(--qz-border);
}

.md-tool__preview :deep(h2) {
  font-size: 1.45em;
  padding-bottom: 0.25em;
  border-bottom: 1px solid var(--qz-border);
}

.md-tool__preview :deep(h3) {
  font-size: 1.2em;
}

.md-tool__preview :deep(p) {
  margin: 0.7em 0;
}

.md-tool__preview :deep(a) {
  color: var(--qz-primary);
  text-decoration: none;
}

.md-tool__preview :deep(a:hover) {
  text-decoration: underline;
}

.md-tool__preview :deep(ul),
.md-tool__preview :deep(ol) {
  padding-left: 1.4em;
  margin: 0.6em 0;
}

.md-tool__preview :deep(blockquote) {
  margin: 0.8em 0;
  padding: 0.4em 1em;
  border-left: 3px solid var(--qz-primary);
  background: var(--qz-surface-2);
  color: var(--qz-text-2);
}

.md-tool__preview :deep(code) {
  padding: 0.15em 0.4em;
  border-radius: 4px;
  background: var(--qz-surface-2);
  font-family: var(--qz-mono);
  font-size: 0.9em;
}

.md-tool__preview :deep(pre) {
  margin: 0.9em 0;
  padding: var(--qz-s3);
  border-radius: var(--qz-r-sm);
  background: var(--qz-surface-2);
  overflow: auto;
}

.md-tool__preview :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: var(--qz-fs-sm);
  line-height: 1.6;
}

.md-tool__preview :deep(table) {
  width: 100%;
  margin: 0.9em 0;
  border-collapse: collapse;
  font-size: var(--qz-fs-md);
}

.md-tool__preview :deep(th),
.md-tool__preview :deep(td) {
  padding: 6px 10px;
  border: 1px solid var(--qz-border);
  text-align: left;
}

.md-tool__preview :deep(th) {
  background: var(--qz-surface-2);
}

.md-tool__preview :deep(img) {
  max-width: 100%;
  border-radius: var(--qz-r-sm);
}

.md-tool__preview :deep(hr) {
  border: none;
  border-top: 1px solid var(--qz-border);
  margin: 1.4em 0;
}

.md-tool__error {
  margin-top: var(--qz-s2);
  flex: none;
}
</style>
