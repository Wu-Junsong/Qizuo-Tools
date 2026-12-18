<script setup lang="ts">
import { computed, ref } from 'vue'
import { PermissionDeniedError } from '@qizuo/plugin-sdk'
import { CloudUploadOutline, NButton, NIcon, NSelect, NSlider, NTag } from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import {
  compressImage,
  formatBytes,
  isHeic,
  isSupportedImage,
  ratioText,
  type OutputMime
} from './compress'

interface Item {
  id: number
  name: string
  originalSize: number
  outputSize: number | null
  blob: Blob | null
  status: 'pending' | 'running' | 'done' | 'error'
  error?: string
}

const MAX_FILES_PER_BATCH = 200
const MAX_FILE_BYTES = 40 * 1024 * 1024
const CONCURRENCY = 2

const ctx = useToolContext()
const toast = useToastStore()

const items = ref<Item[]>([])
const mime = ref<OutputMime>('image/jpeg')
const quality = ref(0.8)
const busy = ref(false)
const fileDenied = ref(false)
const pickError = ref('')
const notice = ref('')
let seq = 0

const mimeOptions = [
  { label: 'JPEG（体积小）', value: 'image/jpeg' },
  { label: 'WebP（更小）', value: 'image/webp' },
  { label: 'PNG（无损）', value: 'image/png' }
]

const doneCount = computed(() => items.value.filter((i) => i.status === 'done').length)
const totalSaved = computed(() =>
  items.value
    .filter((i) => i.status === 'done' && i.outputSize !== null)
    .reduce((sum, i) => sum + Math.max(0, i.originalSize - (i.outputSize ?? 0)), 0)
)

function onMimeChange(value: string): void {
  if (value === 'image/jpeg' || value === 'image/webp' || value === 'image/png') {
    mime.value = value
  }
}

function onQualityChange(value: number): void {
  quality.value = value
}

async function processFiles(files: File[]): Promise<void> {
  if (busy.value) return
  pickError.value = ''
  notice.value = ''
  if (files.length === 0) return
  if (files.length > MAX_FILES_PER_BATCH) {
    toast.error(`单次最多处理 ${MAX_FILES_PER_BATCH} 张图片`)
    return
  }
  const accepted: File[] = []
  const rejected: string[] = []
  for (const file of files) {
    if (isHeic(file)) {
      rejected.push(`${file.name}：暂不支持 HEIC/HEIF，请先转为 JPEG/PNG`)
      continue
    }
    if (!isSupportedImage(file)) {
      rejected.push(`${file.name}：不支持的图片格式`)
      continue
    }
    if (file.size > MAX_FILE_BYTES) {
      rejected.push(`${file.name}：超过 40MB 限制`)
      continue
    }
    accepted.push(file)
  }
  if (rejected.length > 0) notice.value = rejected.join('；')
  if (accepted.length === 0) return

  busy.value = true
  const startIndex = items.value.length
  const newItems: Item[] = accepted.map((file) => ({
    id: ++seq,
    name: file.name,
    originalSize: file.size,
    outputSize: null,
    blob: null,
    status: 'pending'
  }))
  items.value = [...items.value, ...newItems]

  let cursor = 0
  async function worker(): Promise<void> {
    while (cursor < accepted.length) {
      const index = cursor++
      const file = accepted[index]
      if (!file) continue
      const item = newItems[index]
      if (!item) continue
      const reactiveItem = items.value[startIndex + index]
      if (reactiveItem) reactiveItem.status = 'running'
      try {
        const blob = await compressImage(file, { mime: mime.value, quality: quality.value })
        if (reactiveItem) {
          reactiveItem.blob = blob
          reactiveItem.outputSize = blob.size
          reactiveItem.status = 'done'
        }
      } catch (err) {
        if (reactiveItem) {
          reactiveItem.status = 'error'
          reactiveItem.error = err instanceof Error ? err.message : String(err)
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, accepted.length) }, () => worker()))
  busy.value = false
  const finished = items.value.slice(startIndex).filter((i) => i.status === 'done').length
  try {
    await ctx.notification.notify({ title: '图片压缩完成', body: `已处理 ${finished} 张图片` })
  } catch {
    // 通知被静默或系统不支持时不影响界面
  }
}

function onDrop(event: DragEvent): void {
  event.preventDefault()
  const files = Array.from(event.dataTransfer?.files ?? [])
  void processFiles(files)
}

async function pickFiles(): Promise<void> {
  if (fileDenied.value) return
  try {
    const opened = await ctx.file.openFile({
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]
    })
    if (!opened) return
    const copy = opened.data.slice()
    const file = new File([copy.buffer], opened.name)
    await processFiles([file])
  } catch (err) {
    if (err instanceof PermissionDeniedError) {
      fileDenied.value = true
      pickError.value = err.message
      return
    }
    toast.error(err instanceof Error ? err.message : '选择文件失败')
  }
}

function clearList(): void {
  if (busy.value) return
  items.value = []
  notice.value = ''
  pickError.value = ''
}

async function save(item: Item): Promise<void> {
  if (!item.blob) return
  try {
    const ext = mime.value === 'image/jpeg' ? 'jpg' : mime.value === 'image/webp' ? 'webp' : 'png'
    const base = item.name.replace(/\.[^.]+$/, '')
    const data = new Uint8Array(await item.blob.arrayBuffer())
    const saved = await ctx.file.saveFile({
      suggestedName: `${base}-compressed.${ext}`,
      data,
      mime: mime.value,
      filters: [{ name: '图片', extensions: [ext] }]
    })
    if (saved) toast.success('已保存')
  } catch (err) {
    if (err instanceof PermissionDeniedError) toast.error(err.message)
    else toast.error(err instanceof Error ? err.message : '保存失败')
  }
}

function statusText(item: Item): string {
  if (item.status === 'pending') return '等待中'
  if (item.status === 'running') return '处理中…'
  if (item.status === 'error') return item.error ?? '处理失败'
  return ''
}
</script>

<template>
  <div class="img-tool">
    <div
      class="img-tool__drop"
      role="button"
      tabindex="0"
      aria-label="拖拽图片到此处或点击选择文件"
      @click="pickFiles"
      @keydown.enter.prevent="pickFiles"
      @dragover.prevent
      @drop="onDrop"
    >
      <n-icon :size="34" :component="CloudUploadOutline" class="img-tool__drop-icon" />
      <p class="img-tool__drop-title">把图片拖到这里，或点击选择文件</p>
      <p class="qz-hint">支持 JPEG / PNG / WebP / GIF（首帧）；单文件 ≤ 40MB，单批 ≤ 200 张</p>
    </div>

    <p v-if="pickError" class="qz-error-text" role="alert">{{ pickError }}</p>
    <p v-if="notice" class="qz-error-text">{{ notice }}</p>

    <div class="img-tool__options">
      <label class="img-tool__opt">
        <span class="qz-hint">输出格式</span>
        <n-select
          :value="mime"
          size="small"
          :options="mimeOptions"
          class="img-tool__select"
          @update:value="onMimeChange"
        />
      </label>
      <label class="img-tool__opt img-tool__opt--quality">
        <span class="qz-hint">质量 {{ Math.round(quality * 100) }}%</span>
        <n-slider
          :value="quality"
          :min="0.3"
          :max="1"
          :step="0.05"
          :disabled="mime === 'image/png'"
          @update:value="onQualityChange"
        />
      </label>
      <div class="img-tool__summary">
        <n-tag v-if="doneCount > 0" size="small" :bordered="false" type="success">
          已完成 {{ doneCount }} 张
        </n-tag>
        <n-tag v-if="totalSaved > 0" size="small" :bordered="false" type="info">
          共节省 {{ formatBytes(totalSaved) }}
        </n-tag>
        <n-button size="small" quaternary :disabled="busy || items.length === 0" @click="clearList">
          清空列表
        </n-button>
      </div>
    </div>

    <ul v-if="items.length > 0" class="img-tool__list">
      <li v-for="item in items" :key="item.id" class="img-tool__item">
        <div class="img-tool__item-main">
          <span class="img-tool__name">{{ item.name }}</span>
          <span class="qz-hint">
            {{ formatBytes(item.originalSize) }}
            <template v-if="item.status === 'done' && item.outputSize !== null">
              → {{ formatBytes(item.outputSize) }}（{{ ratioText(item.originalSize, item.outputSize) }}）
            </template>
            <template v-else-if="statusText(item)"> · {{ statusText(item) }}</template>
          </span>
        </div>
        <n-button v-if="item.status === 'done'" size="tiny" @click="save(item)">保存</n-button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.img-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.img-tool__drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: var(--qz-s6) var(--qz-s4);
  border: 1.5px dashed var(--qz-border-strong);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.img-tool__drop:hover,
.img-tool__drop:focus-visible {
  border-color: var(--qz-primary);
  background: var(--qz-primary-weak);
}

.img-tool__drop-icon {
  color: var(--qz-primary);
}

.img-tool__drop-title {
  font-size: var(--qz-fs-lg);
  font-weight: 500;
}

.img-tool__options {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: var(--qz-s4);
}

.img-tool__opt {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 170px;
}

.img-tool__opt--quality {
  width: 200px;
}

.img-tool__summary {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  margin-left: auto;
}

.img-tool__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.img-tool__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s3);
  padding: 8px 12px;
  background: var(--qz-surface);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-sm);
}

.img-tool__item-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.img-tool__name {
  font-size: var(--qz-fs-md);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
