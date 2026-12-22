<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import JsBarcode from 'jsbarcode'
import {
  CloudUploadOutline,
  CopyOutline,
  DownloadOutline,
  NAlert,
  NButton,
  NColorPicker,
  NEmpty,
  NIcon,
  NInput,
  NInputNumber,
  NModal,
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
import { createZip } from '@shared/toolkit/zip'
import {
  QR_DOT_STYLES,
  QR_EYE_STYLES,
  QR_FONTS,
  QR_FRAME_STYLES,
  renderStyledQr,
  type QrDotStyle,
  type QrEyeStyle,
  type QrFrameStyle,
  type QrGradient,
  type QrStyleSpec
} from './qr-style'
import { decodeBlob, describeFormat, type ScanResult } from './decoder'

const ctx = useToolContext()
const toast = useToastStore()

const tab = ref('generate')

/* -------------------------------- 生成（批量：每行一个码） -------------------------------- */
const kind = ref<CodeKind>('qr')
const content = ref('https://www.baidu.com')
const qrSize = ref(240)
const qrMargin = ref(2)
const qrLevel = ref<'L' | 'M' | 'Q' | 'H'>('M')
const barWidth = ref(2)
const barHeight = ref(100)
const showText = ref(true)

/* ---------------- 美化（仅二维码）：颜色 / LOGO / 文字 / 边框 / 码点 ---------------- */
const fg = ref('#000000')
const fg2 = ref('#0a84ff')
const gradient = ref<QrGradient>('none')
const eyeOuter = ref('#000000')
const eyeInner = ref('#000000')
const bg = ref('#ffffff')
const dotStyle = ref<QrDotStyle>('square')
const eyeStyle = ref<QrEyeStyle>('square')
const logoDataUrl = ref('')
const logoScale = ref(25)
const logoRoundedBg = ref(true)
const textTopText = ref('')
const textBottomText = ref('')
const textFont = ref(QR_FONTS[0]!.value)
const textBold = ref(false)
const textSize = ref(18)
const textColor = ref('#000000')
const frameStyle = ref<QrFrameStyle>('none')
const frameColor = ref('#000000')
const frameWidth = ref(3)
const framePadding = ref(12)

const gradientOptions = [
  { label: '无渐变', value: 'none' },
  { label: '水平', value: 'h' },
  { label: '垂直', value: 'v' },
  { label: '对角', value: 'diag' }
]

/** 组装渲染参数 */
function buildQrSpec(): QrStyleSpec {
  const mkText = (text: string) =>
    text.trim()
      ? { text: text.trim(), family: textFont.value, bold: textBold.value, size: textSize.value, color: textColor.value }
      : null
  return {
    size: Math.max(80, qrSize.value),
    margin: Math.max(0, qrMargin.value),
    level: qrLevel.value,
    fg: fg.value,
    fg2: fg2.value,
    gradient: gradient.value,
    eyeOuter: eyeOuter.value,
    eyeInner: eyeInner.value,
    bg: bg.value,
    dotStyle: dotStyle.value,
    eyeStyle: eyeStyle.value,
    logo: logoDataUrl.value
      ? { dataUrl: logoDataUrl.value, scale: logoScale.value, roundedBg: logoRoundedBg.value }
      : null,
    textTop: mkText(textTopText.value),
    textBottom: mkText(textBottomText.value),
    frame: frameStyle.value,
    frameColor: frameColor.value,
    frameWidth: Math.max(1, frameWidth.value),
    framePadding: Math.max(4, framePadding.value)
  }
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${mime};base64,${btoa(binary)}`
}

async function pickLogo(): Promise<void> {
  generateError.value = ''
  try {
    const opened = await ctx.file.openFile({
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }]
    })
    if (!opened) return
    const ext = opened.name.split('.').pop()?.toLowerCase() ?? 'png'
    const mime = ext === 'jpg' ? 'image/jpeg' : ext === 'bmp' ? 'image/bmp' : `image/${ext}`
    logoDataUrl.value = bytesToDataUrl(opened.data, mime)
  } catch (err) {
    generateError.value = err instanceof Error ? err.message : '选择 LOGO 失败'
  }
}

/* ---------------- 美化模板：把当前样式存成模板一键复用（localStorage 持久化） ---------------- */
const styleModal = ref(false)
const TEMPLATES_KEY = 'qizuo:code-scanner:qr-templates'

interface QrTemplate {
  name: string
  style: Record<string, unknown>
}

/** 模板快照字段（美化样式全集，含 LOGO 与文字） */
const STYLE_KEYS = [
  'fg',
  'fg2',
  'gradient',
  'eyeOuter',
  'eyeInner',
  'bg',
  'dotStyle',
  'eyeStyle',
  'logoDataUrl',
  'logoScale',
  'logoRoundedBg',
  'textTopText',
  'textBottomText',
  'textFont',
  'textBold',
  'textSize',
  'textColor',
  'frameStyle',
  'frameColor',
  'frameWidth',
  'framePadding'
] as const

const REF_BY_KEY = {
  fg,
  fg2,
  gradient,
  eyeOuter,
  eyeInner,
  bg,
  dotStyle,
  eyeStyle,
  logoDataUrl,
  logoScale,
  logoRoundedBg,
  textTopText,
  textBottomText,
  textFont,
  textBold,
  textSize,
  textColor,
  frameStyle,
  frameColor,
  frameWidth,
  framePadding
}

const templates = ref<QrTemplate[]>([])
const pickedTemplate = ref<string | null>(null)
const templateName = ref('')

const templateOptions = computed(() => templates.value.map((t) => ({ label: t.name, value: t.name })))

function loadTemplates(): void {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY)
    if (!raw) return
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      templates.value = parsed.filter(
        (t): t is QrTemplate => typeof t === 'object' && t !== null && typeof (t as QrTemplate).name === 'string'
      )
    }
  } catch {
    // 坏数据直接忽略
  }
}

function persistTemplates(): void {
  try {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates.value))
  } catch {
    // 存储满等场景静默失败，不影响主流程
  }
}

function saveTemplate(): void {
  const name = templateName.value.trim() || `模板-${new Date().toLocaleString('zh-CN', { hour12: false })}`
  const style: Record<string, unknown> = {}
  for (const key of STYLE_KEYS) {
    style[key] = REF_BY_KEY[key].value
  }
  const existing = templates.value.findIndex((t) => t.name === name)
  if (existing >= 0) templates.value[existing] = { name, style }
  else templates.value.push({ name, style })
  persistTemplates()
  pickedTemplate.value = name
  toast.success(`已保存模板「${name}」`)
}

function applyPickedTemplate(): void {
  const t = templates.value.find((x) => x.name === pickedTemplate.value)
  if (!t) return
  for (const key of STYLE_KEYS) {
    const v = t.style[key]
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      REF_BY_KEY[key].value = v
    }
  }
  templateName.value = t.name
  toast.success(`已应用模板「${t.name}」`)
}

function removePickedTemplate(): void {
  templates.value = templates.value.filter((x) => x.name !== pickedTemplate.value)
  persistTemplates()
  pickedTemplate.value = null
}

/** 批量条数上限：防止粘贴超长文本把页面拖死 */
const MAX_LINES = 200
const generateError = ref('')

interface GeneratedItem {
  /** 该行的编码内容 */
  text: string
  /** PNG dataURL（该行生成失败时为空串） */
  dataUrl: string
  /** 该行的错误说明（成功时为空） */
  error: string
}

const items = ref<GeneratedItem[]>([])

const formatOptions = CODE_FORMATS.map((f) => ({
  label: f.label,
  value: f.value,
  hint: f.hint
}))

const currentFormat = computed(() => CODE_FORMATS.find((f) => f.value === kind.value) ?? CODE_FORMATS[0])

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

/** 离屏渲染一行内容为 PNG dataURL（不依赖页面里的画布节点），失败抛错由调用方逐行捕获 */
async function renderOne(text: string): Promise<string> {
  if (isQr.value) {
    const canvas = document.createElement('canvas')
    await renderStyledQr(canvas, text, buildQrSpec())
    return canvas.toDataURL('image/png')
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  JsBarcode(svg, text, {
    format: BARCODE_FORMAT[kind.value],
    width: Math.max(0.6, barWidth.value),
    height: Math.max(30, barHeight.value),
    margin: 8,
    displayValue: showText.value,
    fontSize: 14,
    textMargin: 2
  })
  const xml = new XMLSerializer().serializeToString(svg)
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const img = await loadImage(url)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, img.naturalWidth)
    canvas.height = Math.max(1, img.naturalHeight)
    const g = canvas.getContext('2d')
    if (!g) throw new Error('无法创建画布')
    g.fillStyle = 'white'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.drawImage(img, 0, 0)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 批量生成：按行拆分，逐行渲染；单行失败只影响该行 */
async function generateAll(): Promise<void> {
  generateError.value = ''
  const lines = content.value
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  if (lines.length > MAX_LINES) {
    generateError.value = `内容超过 ${MAX_LINES} 行，仅生成前 ${MAX_LINES} 行`
  }
  const batch = lines.slice(0, MAX_LINES)
  if (batch.length === 0) {
    items.value = []
    return
  }
  await nextTick()
  const results = await Promise.all(
    batch.map(async (text): Promise<GeneratedItem> => {
      try {
        const check = validateCodeContent(kind.value, text)
        if (!check.valid) return { text, dataUrl: '', error: check.error ?? '内容不合法' }
        return { text, dataUrl: await renderOne(text), error: '' }
      } catch (err) {
        return { text, dataUrl: '', error: err instanceof Error ? err.message : '生成失败' }
      }
    })
  )
  items.value = results
}

let genTimer: number | null = null
watch(
  [
    kind,
    content,
    qrSize,
    qrMargin,
    qrLevel,
    barWidth,
    barHeight,
    showText,
    fg,
    fg2,
    gradient,
    eyeOuter,
    eyeInner,
    bg,
    dotStyle,
    eyeStyle,
    logoDataUrl,
    logoScale,
    logoRoundedBg,
    textTopText,
    textBottomText,
    textFont,
    textBold,
    textSize,
    textColor,
    frameStyle,
    frameColor,
    frameWidth,
    framePadding
  ],
  () => {
    // 输入防抖：批量渲染较重，停顿 250ms 再生成
    if (genTimer !== null) window.clearTimeout(genTimer)
    genTimer = window.setTimeout(() => void generateAll(), 250)
  }
)

// 从识别页切回生成页时补一次生成
watch(tab, (value) => {
  if (value === 'generate') void generateAll()
})

onMounted(() => {
  void generateAll()
  loadTemplates()
})

onBeforeUnmount(() => {
  if (genTimer !== null) window.clearTimeout(genTimer)
})

function safeFileName(text: string, index: number): string {
  const slug = text.slice(0, 16).replace(/[\\/:*?"<>|\s]+/g, '_')
  return `${index + 1}-${slug || 'code'}-${Date.now()}.png`
}

async function copyPng(item: GeneratedItem, index: number): Promise<void> {
  if (!item.dataUrl) return
  try {
    await ctx.clipboard.writeImage(item.dataUrl)
    toast.success(`第 ${index + 1} 个图片已复制`)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '复制图片失败')
  }
}

async function exportPng(item: GeneratedItem, index: number): Promise<void> {
  if (!item.dataUrl) return
  try {
    const bytes = dataUrlToBytes(item.dataUrl)
    const saved = await ctx.file.saveFile({
      suggestedName: safeFileName(item.text, index),
      data: bytes,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    })
    if (saved) toast.success('已保存图片')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '导出失败')
  }
}

function dataUrlToBytes(dataUrl: string): Uint8Array<ArrayBuffer> {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const binary = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** 成功生成的条数（>0 时显示「导出全部 ZIP」） */
const successCount = computed(() => items.value.filter((i) => i.dataUrl).length)

/** 批量导出：所有成功的 PNG 打包成一个 zip 存盘 */
async function exportAllZip(): Promise<void> {
  const entries = items.value
    .map((item, index) =>
      item.dataUrl
        ? { name: safeFileName(item.text, index), data: dataUrlToBytes(item.dataUrl) }
        : null
    )
    .filter((e): e is { name: string; data: Uint8Array<ArrayBuffer> } => e !== null)
  if (entries.length === 0) return
  try {
    const zip = createZip(entries)
    const saved = await ctx.file.saveFile({
      suggestedName: `codes-${Date.now()}.zip`,
      data: zip,
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
    })
    if (saved) toast.success(`已打包 ${entries.length} 个图片`)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '打包失败')
  }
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
          type="textarea"
          class="code-tool__textarea"
          placeholder="要编码的内容，每行一个；多行会批量生成多个码"
          spellcheck="false"
          aria-label="编码内容"
          :autosize="{ minRows: 8, maxRows: 14 }"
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

        <!-- 二维码美化：设置收进弹窗，支持模板复用 -->
        <template v-if="isQr">
          <div class="code-tool__row">
            <n-button size="small" type="primary" secondary @click="styleModal = true">美化设置</n-button>
            <span class="code-tool__hint">颜色 / 码点 / LOGO / 文字 / 边框，可存成模板一键复用</span>
          </div>

          <n-modal v-model:show="styleModal" preset="card" title="二维码美化" style="width: 840px; max-width: 94vw">
            <!-- 模板条：保存当前样式 / 应用 / 删除 -->
            <div class="code-tool__row code-tool__tpl">
              <n-select
                v-model:value="pickedTemplate"
                size="small"
                class="code-tool__kind"
                :options="templateOptions"
                placeholder="选择已保存的模板"
                clearable
              />
              <n-button size="small" secondary :disabled="!pickedTemplate" @click="applyPickedTemplate">应用</n-button>
              <n-button size="small" quaternary :disabled="!pickedTemplate" @click="removePickedTemplate">删除</n-button>
              <n-input v-model:value="templateName" size="small" style="width: 150px" placeholder="模板名称" />
              <n-button size="small" type="primary" secondary @click="saveTemplate">保存当前样式</n-button>
            </div>

            <div class="code-tool__modal-body">
            <div class="code-tool__section-title">颜色与码点</div>
          <div class="code-tool__options">
            <label class="code-tool__field">
              <span>码点颜色</span>
              <n-color-picker v-model:value="fg" size="small" :show-alpha="false" :modes="['hex']" />
            </label>
            <label class="code-tool__field">
              <span>渐变方向</span>
              <n-select v-model:value="gradient" size="small" :options="gradientOptions" />
            </label>
            <label class="code-tool__field">
              <span>渐变色</span>
              <n-color-picker v-model:value="fg2" size="small" :show-alpha="false" :modes="['hex']" />
            </label>
            <label class="code-tool__field">
              <span>码眼外圈</span>
              <n-color-picker v-model:value="eyeOuter" size="small" :show-alpha="false" :modes="['hex']" />
            </label>
            <label class="code-tool__field">
              <span>码眼内芯</span>
              <n-color-picker v-model:value="eyeInner" size="small" :show-alpha="false" :modes="['hex']" />
            </label>
            <label class="code-tool__field">
              <span>背景色</span>
              <n-color-picker v-model:value="bg" size="small" :show-alpha="false" :modes="['hex']" />
            </label>
            <label class="code-tool__field">
              <span>码点样式</span>
              <n-select v-model:value="dotStyle" size="small" :options="QR_DOT_STYLES" />
            </label>
            <label class="code-tool__field">
              <span>码眼样式</span>
              <n-select v-model:value="eyeStyle" size="small" :options="QR_EYE_STYLES" />
            </label>
          </div>

          <div class="code-tool__section-title">LOGO</div>
          <div class="code-tool__options">
            <div class="code-tool__field">
              <span>LOGO 图片</span>
              <div class="code-tool__row">
                <n-button size="small" secondary @click="pickLogo">{{ logoDataUrl ? '更换 LOGO' : '选择 LOGO' }}</n-button>
                <n-button v-if="logoDataUrl" size="small" quaternary @click="logoDataUrl = ''">清除</n-button>
                <img v-if="logoDataUrl" :src="logoDataUrl" class="code-tool__logo-preview" alt="" />
              </div>
            </div>
            <label class="code-tool__field">
              <span>LOGO 大小（%）</span>
              <n-input-number v-model:value="logoScale" size="small" :min="10" :max="40" :step="5" />
            </label>
            <label class="code-tool__field code-tool__field--inline">
              <span>白色圆角衬底</span>
              <n-switch v-model:value="logoRoundedBg" size="small" />
            </label>
          </div>

          <div class="code-tool__section-title">文字</div>
          <div class="code-tool__options">
            <label class="code-tool__field">
              <span>上方文字</span>
              <n-input v-model:value="textTopText" size="small" placeholder="留空则不显示" />
            </label>
            <label class="code-tool__field">
              <span>下方文字</span>
              <n-input v-model:value="textBottomText" size="small" placeholder="留空则不显示" />
            </label>
            <label class="code-tool__field">
              <span>字体</span>
              <n-select v-model:value="textFont" size="small" :options="QR_FONTS" />
            </label>
            <label class="code-tool__field">
              <span>字号（px）</span>
              <n-input-number v-model:value="textSize" size="small" :min="10" :max="64" :step="2" />
            </label>
            <label class="code-tool__field">
              <span>文字颜色</span>
              <n-color-picker v-model:value="textColor" size="small" :show-alpha="false" :modes="['hex']" />
            </label>
            <label class="code-tool__field code-tool__field--inline">
              <span>加粗</span>
              <n-switch v-model:value="textBold" size="small" />
            </label>
          </div>

          <div class="code-tool__section-title">边框</div>
          <div class="code-tool__options">
            <label class="code-tool__field">
              <span>边框样式</span>
              <n-select v-model:value="frameStyle" size="small" :options="QR_FRAME_STYLES" />
            </label>
            <label class="code-tool__field">
              <span>边框颜色</span>
              <n-color-picker v-model:value="frameColor" size="small" :show-alpha="false" :modes="['hex']" />
            </label>
            <label class="code-tool__field">
              <span>线宽（px）</span>
              <n-input-number v-model:value="frameWidth" size="small" :min="1" :max="12" :step="1" />
            </label>
            <label class="code-tool__field">
              <span>边框距离（px）</span>
              <n-input-number v-model:value="framePadding" size="small" :min="4" :max="60" :step="2" />
            </label>
          </div>
            </div>
          </n-modal>
        </template>

        <n-alert v-if="generateError" type="warning" :bordered="false" :title="generateError" />

        <n-empty
          v-if="items.length === 0"
          description="输入内容后自动生成，每行一个码"
          class="code-tool__empty"
        />

        <div v-else class="code-tool__grid">
          <div v-for="(item, i) in items" :key="`${item.text}-${i}`" class="code-tool__item">
            <template v-if="item.dataUrl">
              <img :src="item.dataUrl" class="code-tool__item-img" alt="" draggable="false" />
              <div class="code-tool__item-text" :title="item.text">{{ item.text }}</div>
              <div class="code-tool__item-actions">
                <n-button size="tiny" quaternary @click="copyPng(item, i)">
                  <template #icon>
                    <n-icon :size="13" :component="CopyOutline" />
                  </template>
                  复制
                </n-button>
                <n-button size="tiny" quaternary @click="exportPng(item, i)">
                  <template #icon>
                    <n-icon :size="13" :component="DownloadOutline" />
                  </template>
                  导出
                </n-button>
              </div>
            </template>
            <template v-else>
              <div class="code-tool__item-fail">
                <span class="code-tool__item-text" :title="item.text">{{ item.text }}</span>
                <n-alert type="error" :bordered="false" :title="item.error" />
              </div>
            </template>
          </div>
        </div>
        <div v-if="successCount > 0" class="code-tool__actions">
          <n-button size="small" type="primary" secondary @click="exportAllZip">
            <template #icon>
              <n-icon :size="15" :component="DownloadOutline" />
            </template>
            导出全部 ZIP（{{ successCount }}）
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

/* 批量输入的大号多行输入框 */
.code-tool__textarea :deep(.n-input__textarea-el) {
  font-family: var(--qz-mono);
  line-height: 1.6;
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

.code-tool__section-title {
  margin-top: var(--qz-s1);
  font-size: var(--qz-fs-sm);
  font-weight: 600;
  color: var(--qz-text-2);
}

/* 美化弹窗内容：模板条与设置区纵向排布，超高滚动 */
.code-tool__tpl {
  padding-bottom: var(--qz-s2);
  border-bottom: 1px solid var(--qz-border);
}

.code-tool__modal-body {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
  max-height: 62vh;
  overflow: auto;
  padding-top: var(--qz-s3);
}

.code-tool__options :deep(.n-color-picker) {
  height: 30px;
}

.code-tool__logo-preview {
  height: 32px;
  max-width: 80px;
  object-fit: contain;
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-sm, 6px);
  background: #fff;
}

/* 批量结果网格 */
.code-tool__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: var(--qz-s3);
}

.code-tool__item {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.code-tool__item-img {
  width: 100%;
  object-fit: contain;
  background: #fff;
  border-radius: var(--qz-r-sm, 6px);
  image-rendering: pixelated;
}

.code-tool__item-text {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.code-tool__item-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--qz-s1);
}

.code-tool__item-fail {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  min-height: 120px;
  justify-content: center;
}

.code-tool__item-fail .code-tool__item-text {
  white-space: normal;
  word-break: break-all;
}

.code-tool__empty {
  padding: var(--qz-s6) 0;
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
