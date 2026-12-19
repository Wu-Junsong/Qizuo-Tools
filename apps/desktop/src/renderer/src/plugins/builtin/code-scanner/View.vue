<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import JsBarcode from 'jsbarcode'
import QRCode from 'qrcode'
import {
  CloudUploadOutline,
  CopyOutline,
  DownloadOutline,
  NAlert,
  NButton,
  NEmpty,
  NIcon,
  NInput,
  NInputNumber,
  NSelect,
  NSwitch,
  NTabPane,
  NTabs,
  NTag
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import { CODE_FORMATS, validateCodeContent, type CodeKind } from '@shared/toolkit/barcode'
import { decodeBlob, describeFormat, type ScanResult } from './decoder'

const ctx = useToolContext()
const toast = useToastStore()

const tab = ref('generate')

/* -------------------------------- 生成 -------------------------------- */
const kind = ref<CodeKind>('qr')
const content = ref('https://www.baidu.com')
const qrSize = ref(240)
const qrMargin = ref(2)
const qrLevel = ref<'L' | 'M' | 'Q' | 'H'>('M')
const barWidth = ref(2)
const barHeight = ref(100)
const showText = ref(true)
const qrCanvas = ref<HTMLCanvasElement | null>(null)
const barSvg = ref<SVGElement | null>(null)
const generateError = ref('')

const formatOptions = CODE_FORMATS.map((f) => ({
  label: f.label,
  value: f.value,
  hint: f.hint
}))

const currentFormat = computed(() => CODE_FORMATS.find((f) => f.value === kind.value) ?? CODE_FORMATS[0])

const validation = computed(() => validateCodeContent(kind.value, content.value))

const isQr = computed(() => kind.value === 'qr')

/** JsBarcode 的格式名 */
const BARCODE_FORMAT: Record<CodeKind, string> = {
  qr: 'QRCODE',
  code128: 'CODE128',
  ean13: 'EAN13',
  ean8: 'EAN8',
  upca: 'UPC',
  code39: 'CODE39'
}

async function render(): Promise<void> {
  generateError.value = ''
  const text = content.value.trim()
  if (!text) {
    generateError.value = '请输入内容'
    return
  }
  const check = validation.value
  if (!check.valid) {
    generateError.value = check.error
    return
  }
  await nextTick()
  try {
    if (isQr.value) {
      const canvas = qrCanvas.value
      if (!canvas) return
      await QRCode.toCanvas(canvas, text, {
        width: Math.max(80, qrSize.value),
        margin: Math.max(0, qrMargin.value),
        errorCorrectionLevel: qrLevel.value
      })
    } else {
      const svg = barSvg.value
      if (!svg) return
      JsBarcode(svg, text, {
        format: BARCODE_FORMAT[kind.value],
        width: Math.max(0.6, barWidth.value),
        height: Math.max(30, barHeight.value),
        margin: 8,
        displayValue: showText.value,
        fontSize: 14,
        textMargin: 2
      })
    }
  } catch (err) {
    generateError.value = err instanceof Error ? err.message : '生成失败'
  }
}

watch([kind, content, qrSize, qrMargin, qrLevel, barWidth, barHeight, showText], () => {
  void render()
})

// 从识别页切回生成页时画布可能被重新挂载，需要补画一次
watch(tab, (value) => {
  if (value === 'generate') void render()
})

// 首屏必须主动绘制一次：watch 默认不触发，初始值已就绪
onMounted(() => {
  void render()
})

/** 生成当前二维码/条码的 PNG dataURL（二维码走 canvas，条码走 SVG 转图片） */
async function renderPngDataUrl(): Promise<string | null> {
  if (isQr.value) {
    const canvas = qrCanvas.value
    if (!canvas) return null
    return canvas.toDataURL('image/png')
  }
  const svg = barSvg.value
  if (!svg) return null
  const xml = new XMLSerializer().serializeToString(svg)
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const img = await loadImage(url)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, img.naturalWidth)
    canvas.height = Math.max(1, img.naturalHeight)
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return null
    ctx2d.fillStyle = 'white'
    ctx2d.fillRect(0, 0, canvas.width, canvas.height)
    ctx2d.drawImage(img, 0, 0)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function exportPng(): Promise<void> {
  try {
    const dataUrl = await renderPngDataUrl()
    if (!dataUrl) return
    const bytes = dataUrlToBytes(dataUrl)
    const saved = await ctx.file.saveFile({
      suggestedName: `code-${Date.now()}.png`,
      data: bytes,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    })
    if (saved) toast.success('已保存图片')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '导出失败')
  }
}

async function copyPng(): Promise<void> {
  try {
    const dataUrl = await renderPngDataUrl()
    if (!dataUrl) return
    await ctx.clipboard.writeImage(dataUrl)
    toast.success('已复制图片')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '复制图片失败')
  }
}

async function copyContent(): Promise<void> {
  const ok = await copyText(content.value)
  if (ok) toast.success('已复制内容')
  else toast.error('复制失败')
}

function dataUrlToBytes(dataUrl: string): Uint8Array<ArrayBuffer> {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const binary = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = src
  })
}

/* -------------------------------- 识别 -------------------------------- */
const scanDragging = ref(false)
const scanning = ref(false)
const scanError = ref('')
const scanResult = ref<ScanResult | null>(null)
const previewUrl = ref('')

async function scanBlob(blob: Blob, name: string): Promise<void> {
  scanning.value = true
  scanError.value = ''
  scanResult.value = null
  try {
    const result = await decodeBlob(blob)
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = URL.createObjectURL(blob)
    if (!result) {
      scanError.value = `未能在「${name}」中识别出二维码或条码`
      return
    }
    scanResult.value = result
  } catch (err) {
    scanError.value = err instanceof Error ? err.message : '识别失败'
  } finally {
    scanning.value = false
  }
}

async function pickImage(): Promise<void> {
  try {
    const opened = await ctx.file.openFile({
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp'] }]
    })
    if (!opened) return
    const blob = new Blob([new Uint8Array(opened.data)], { type: 'application/octet-stream' })
    await scanBlob(blob, opened.name)
  } catch (err) {
    scanError.value = err instanceof Error ? err.message : '读取图片失败'
  }
}

async function onDrop(event: DragEvent): Promise<void> {
  scanDragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (!file) return
  await scanBlob(file, file.name)
}

async function onPaste(event: ClipboardEvent): Promise<void> {
  const file = event.clipboardData?.files?.[0]
  if (!file || !file.type.startsWith('image/')) return
  event.preventDefault()
  await scanBlob(file, file.name)
}

async function copyScanText(): Promise<void> {
  if (!scanResult.value) return
  const ok = await copyText(scanResult.value.text)
  if (ok) toast.success('已复制识别结果')
  else toast.error('复制失败')
}

onBeforeUnmount(() => {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
})
</script>

<template>
  <div class="code-tool">
    <n-tabs v-model:value="tab" type="line" animated>
      <n-tab-pane name="generate" tab="生成">
        <div class="code-tool__row">
          <n-select
            v-model:value="kind"
            class="code-tool__kind"
            size="small"
            :options="formatOptions"
          />
          <span class="code-tool__hint">{{ currentFormat?.hint }}</span>
        </div>

        <n-input
          v-model:value="content"
          placeholder="要编码的内容"
          spellcheck="false"
          aria-label="编码内容"
        />

        <div class="code-tool__options">
          <template v-if="isQr">
            <label class="code-tool__field">
              <span>尺寸（px）</span>
              <n-input-number v-model:value="qrSize" size="small" :min="80" :max="1024" :step="20" />
            </label>
            <label class="code-tool__field">
              <span>留白（模块）</span>
              <n-input-number v-model:value="qrMargin" size="small" :min="0" :max="16" />
            </label>
            <label class="code-tool__field">
              <span>纠错级别</span>
              <n-select
                v-model:value="qrLevel"
                size="small"
                :options="[
                  { label: 'L（约 7%）', value: 'L' },
                  { label: 'M（约 15%）', value: 'M' },
                  { label: 'Q（约 25%）', value: 'Q' },
                  { label: 'H（约 30%）', value: 'H' }
                ]"
              />
            </label>
          </template>
          <template v-else>
            <label class="code-tool__field">
              <span>单条宽度</span>
              <n-input-number v-model:value="barWidth" size="small" :min="1" :max="6" :step="0.5" />
            </label>
            <label class="code-tool__field">
              <span>条高（px）</span>
              <n-input-number v-model:value="barHeight" size="small" :min="40" :max="300" :step="10" />
            </label>
            <label class="code-tool__field code-tool__field--inline">
              <span>显示原文</span>
              <n-switch v-model:value="showText" size="small" />
            </label>
          </template>
        </div>

        <n-alert v-if="generateError" type="error" :bordered="false" :title="generateError" />

        <div class="code-tool__preview">
          <div v-if="isQr" class="code-tool__canvas-wrap">
            <canvas ref="qrCanvas" class="code-tool__canvas" />
          </div>
          <div v-else class="code-tool__svg-wrap">
            <svg ref="barSvg" class="code-tool__svg" />
          </div>
        </div>

        <div class="code-tool__actions">
          <n-button size="small" type="primary" secondary @click="copyPng">
            <template #icon>
              <n-icon :size="15" :component="CopyOutline" />
            </template>
            复制 PNG
          </n-button>
          <n-button size="small" secondary @click="exportPng">
            <template #icon>
              <n-icon :size="15" :component="DownloadOutline" />
            </template>
            导出 PNG
          </n-button>
          <n-button size="small" quaternary @click="copyContent">
            <template #icon>
              <n-icon :size="15" :component="CopyOutline" />
            </template>
            复制内容
          </n-button>
        </div>
      </n-tab-pane>

      <n-tab-pane name="scan" tab="识别">
        <div
          class="code-tool__drop"
          :class="{ 'is-dragging': scanDragging }"
          tabindex="0"
          @dragenter.prevent="scanDragging = true"
          @dragover.prevent="scanDragging = true"
          @dragleave.prevent="scanDragging = false"
          @drop.prevent="onDrop"
          @paste="onPaste"
        >
          <n-icon :size="38" :component="CloudUploadOutline" class="code-tool__drop-icon" />
          <p class="code-tool__drop-title">把图片拖到这里，或直接粘贴截图</p>
          <n-button size="small" type="primary" :loading="scanning" @click="pickImage">
            选择图片
          </n-button>
        </div>

        <div v-if="previewUrl" class="code-tool__scan-preview">
          <img :src="previewUrl" alt="待识别的图片" />
        </div>

        <n-alert v-if="scanError" type="warning" :bordered="false" :title="scanError" />

        <div v-if="scanResult" class="code-tool__result">
          <div class="code-tool__result-head">
            <n-tag size="small" :bordered="false" type="success">
              {{ describeFormat(scanResult.format) }}
            </n-tag>
            <n-button size="tiny" quaternary @click="copyScanText">
              <template #icon>
                <n-icon :size="14" :component="CopyOutline" />
              </template>
              复制
            </n-button>
          </div>
          <pre class="code-tool__result-text">{{ scanResult.text }}</pre>
        </div>
        <n-empty v-else-if="!scanError" description="等待识别" class="code-tool__empty" />
      </n-tab-pane>
    </n-tabs>
  </div>
</template>

<style scoped>
.code-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

/* 两个 Tab 内容区统一纵向节奏：元素间距一律 s3，替代零散的 margin-top */
.code-tool :deep(.n-tab-pane) {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
  padding-top: var(--qz-s2);
}

.code-tool__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s3);
  flex-wrap: wrap;
}

.code-tool__kind {
  width: 220px;
}

.code-tool__hint {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
}

.code-tool__options {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: var(--qz-s3);
}

.code-tool__field {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.code-tool__field--inline {
  justify-content: space-between;
}

.code-tool__preview {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--qz-s4);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  min-height: 180px;
  overflow: auto;
}

.code-tool__canvas-wrap,
.code-tool__svg-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
}

.code-tool__canvas {
  display: block;
  image-rendering: pixelated;
}

.code-tool__svg {
  display: block;
  max-width: 100%;
}

.code-tool__actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.code-tool__drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--qz-s2);
  padding: var(--qz-s6) var(--qz-s4);
  border: 1px dashed var(--qz-border-strong);
  border-radius: var(--qz-r-lg);
  background: var(--qz-surface);
  outline: none;
}

.code-tool__drop.is-dragging {
  border-color: var(--qz-primary);
}

.code-tool__drop-icon {
  color: var(--qz-primary);
}

.code-tool__drop-title {
  margin: 0;
  color: var(--qz-text-2);
  font-size: var(--qz-fs-md);
}

.code-tool__scan-preview {
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  text-align: center;
}

.code-tool__scan-preview img {
  max-width: 100%;
  max-height: 260px;
}

.code-tool__result {
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.code-tool__result-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
}

.code-tool__result-text {
  margin: 0;
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text);
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
