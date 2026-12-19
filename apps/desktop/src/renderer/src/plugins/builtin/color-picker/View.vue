<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  AddOutline,
  ColorPaletteOutline,
  CopyOutline,
  NAlert,
  NButton,
  NEmpty,
  NIcon,
  NInput
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import {
  contrastColor,
  formatHsl,
  formatRgb,
  hexToRgb,
  normalizeHex,
  rgbToHsl
} from '@shared/toolkit/color'

interface EyeDropperResult {
  sRGBHex: string
}
interface EyeDropperInstance {
  open(options?: { signal?: AbortSignal }): Promise<EyeDropperResult>
}
interface EyeDropperCtor {
  new (): EyeDropperInstance
}

const current = ref('#0A84FF')
const manualInput = ref('#0A84FF')
const palette = ref<string[]>([])
const recent = ref<string[]>([])
const error = ref('')
const busy = ref(false)

const ctx = useToolContext()
const toast = useToastStore()

const rgb = computed(() => hexToRgb(current.value))
const hsl = computed(() => (rgb.value ? rgbToHsl(rgb.value) : { h: 0, s: 0, l: 0 }))
const textColor = computed(() => contrastColor(current.value))
const eyeDropperSupported = computed(
  () => typeof (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper === 'function'
)

/* ------------------------------ 持久化 ------------------------------ */

async function loadPalette(): Promise<void> {
  try {
    const saved = await ctx.storage.get<string[]>('palette')
    palette.value = Array.isArray(saved) ? saved.filter((c) => normalizeHex(c)) : []
    const savedRecent = await ctx.storage.get<string[]>('recent')
    recent.value = Array.isArray(savedRecent) ? savedRecent.filter((c) => normalizeHex(c)) : []
  } catch {
    palette.value = []
    recent.value = []
  }
}

async function persistPalette(): Promise<void> {
  try {
    await ctx.storage.set('palette', palette.value)
    await ctx.storage.set('recent', recent.value)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存调色板失败'
  }
}

/* ------------------------------ 取色 ------------------------------ */

function applyColor(hex: string): void {
  const normalized = normalizeHex(hex)
  if (!normalized) return
  current.value = normalized
  manualInput.value = normalized
  recent.value = [normalized, ...recent.value.filter((c) => c !== normalized)].slice(0, 24)
  void persistPalette()
}

/**
 * 系统取色器（Chromium EyeDropper）：点哪取哪。
 * 注意：Electron 下该取色器只在当前 web contents 覆盖的区域内取样，
 * 也就是「只能取窗口里的颜色」，窗口外取不到 —— 跨窗口取色请用「屏幕取色」。
 */
async function pickByEyeDropper(): Promise<void> {
  error.value = ''
  const Ctor = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper
  if (!Ctor) {
    error.value = '当前环境不支持窗口内取色，请改用「屏幕取色」'
    return
  }
  busy.value = true
  try {
    const result = await new Ctor().open()
    if (result?.sRGBHex) applyColor(result.sRGBHex)
  } catch (err) {
    // 用户按 Esc 取消属于正常路径
    const message = err instanceof Error ? err.message : ''
    if (!/cancel/i.test(message)) error.value = message || '取色失败'
  } finally {
    busy.value = false
  }
}

/**
 * 屏幕取色（微信式放大镜）：
 * 隐藏本应用窗口 → 逐屏抓取画面 → 全屏覆盖层上跟随放大镜（像素格 + 十字准星 + HEX），
 * 单击即取该像素颜色，Esc / 右键取消。多屏时每块屏都有自己的覆盖层。
 */
async function pickByOverlay(): Promise<void> {
  error.value = ''
  busy.value = true
  try {
    const hex = await ctx.screenColor.pickColor()
    if (hex) {
      applyColor(hex)
      toast.success(`已取色 ${hex}`)
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '取色失败'
  } finally {
    busy.value = false
  }
}

/* ------------------------------ 调色板 ------------------------------ */

async function addToPalette(): Promise<void> {
  const hex = normalizeHex(current.value)
  if (!hex) return
  if (palette.value.includes(hex)) {
    toast.info('该颜色已在调色板中')
    return
  }
  palette.value = [hex, ...palette.value]
  await persistPalette()
  toast.success('已加入调色板')
}

async function removeFromPalette(hex: string): Promise<void> {
  palette.value = palette.value.filter((c) => c !== hex)
  await persistPalette()
}

async function clearPalette(): Promise<void> {
  palette.value = []
  recent.value = []
  await persistPalette()
  toast.success('已清空调色板')
}

function onManualInput(value: string): void {
  manualInput.value = value
  const normalized = normalizeHex(value)
  if (normalized) applyColor(normalized)
}

async function copyValue(text: string, label: string): Promise<void> {
  const ok = await copyText(text)
  if (ok) toast.success(`已复制${label}`)
  else toast.error('复制失败')
}

onMounted(() => {
  void loadPalette()
})
</script>

<template>
  <div class="color-tool">
    <!-- 当前颜色 -->
    <div class="color-tool__hero" :style="{ background: current }">
      <span class="color-tool__hero-hex" :style="{ color: textColor }">{{ current }}</span>
      <span class="color-tool__hero-name" :style="{ color: textColor }">当前取色</span>
    </div>

    <div class="color-tool__actions">
      <n-button type="primary" :loading="busy" @click="pickByOverlay">
        <template #icon>
          <n-icon :size="16" :component="ColorPaletteOutline" />
        </template>
        屏幕取色
      </n-button>
      <n-button v-if="eyeDropperSupported" :loading="busy" @click="pickByEyeDropper">
        窗口内取色
      </n-button>
      <n-button quaternary @click="addToPalette">
        <template #icon>
          <n-icon :size="16" :component="AddOutline" />
        </template>
        加入调色板
      </n-button>
    </div>

    <n-alert v-if="error" type="error" :bordered="false" :title="error" />
    <p class="qz-hint">
      「屏幕取色」先隐藏本应用窗口再抓取屏幕（含多屏），<b>软件外的桌面与其他应用都能取</b>；
      「窗口内取色」用的是 Chromium 内置取色放大镜，响应更快，但受浏览器限制只能取本窗口内的颜色。
    </p>

    <!-- 格式 -->
    <div class="color-tool__panel">
      <div class="color-tool__field">
        <span class="color-tool__label">HEX</span>
        <n-input :value="manualInput" size="small" @update:value="onManualInput">
          <template #prefix>
            <span class="color-tool__dot" :style="{ background: current }" />
          </template>
        </n-input>
        <n-button text size="tiny" @click="copyValue(current, 'HEX')">
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
        </n-button>
      </div>
      <div class="color-tool__field">
        <span class="color-tool__label">RGB</span>
        <n-input :value="rgb ? formatRgb(rgb) : ''" size="small" readonly />
        <n-button text size="tiny" @click="copyValue(rgb ? formatRgb(rgb) : '', 'RGB')">
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
        </n-button>
      </div>
      <div class="color-tool__field">
        <span class="color-tool__label">HSL</span>
        <n-input :value="formatHsl(hsl)" size="small" readonly />
        <n-button text size="tiny" @click="copyValue(formatHsl(hsl), 'HSL')">
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
        </n-button>
      </div>
    </div>

    <!-- 调色板（长期保存） -->
    <section class="color-tool__section">
      <div class="color-tool__section-head">
        <span class="color-tool__section-title">调色板（{{ palette.length }}）· 保存在本地，长期可用</span>
        <n-button v-if="palette.length > 0" text size="tiny" @click="clearPalette">清空</n-button>
      </div>
      <div v-if="palette.length > 0" class="color-tool__swatches">
        <div v-for="hex in palette" :key="hex" class="color-tool__swatch" :style="{ background: hex }">
          <button type="button" class="color-tool__swatch-hit" :title="hex" @click="applyColor(hex)">
            <span class="color-tool__swatch-hex" :style="{ color: contrastColor(hex) }">{{ hex }}</span>
          </button>
          <button type="button" class="color-tool__swatch-del" title="移除" @click="removeFromPalette(hex)">
            ×
          </button>
        </div>
      </div>
      <n-empty v-else description="还没有收藏的颜色" size="small">
        <template #extra>
          <p class="qz-hint">取色后点「加入调色板」，颜色会长期保存下来</p>
        </template>
      </n-empty>
    </section>

    <!-- 最近取色 -->
    <section v-if="recent.length > 0" class="color-tool__section">
      <div class="color-tool__section-head">
        <span class="color-tool__section-title">最近取色</span>
      </div>
      <div class="color-tool__swatches color-tool__swatches--small">
        <button
          v-for="hex in recent"
          :key="hex"
          type="button"
          class="color-tool__swatch-hit"
          :style="{ background: hex }"
          :title="hex"
          @click="applyColor(hex)"
        >
          <span class="color-tool__swatch-hex" :style="{ color: contrastColor(hex) }">{{ hex }}</span>
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.color-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.color-tool__hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 132px;
  border-radius: var(--qz-r-lg);
  border: 1px solid var(--qz-border);
  transition: background 0.15s ease;
}

.color-tool__hero-hex {
  font-family: var(--qz-mono);
  font-size: 30px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.color-tool__hero-name {
  font-size: var(--qz-fs-xs);
  opacity: 0.75;
}

.color-tool__actions {
  display: flex;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.color-tool__panel {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.color-tool__field {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.color-tool__field :deep(.n-input) {
  flex: 1;
}

/* 字段名（HEX / RGB / HSL）：固定宽度，仅用于短标签 */
.color-tool__label {
  width: 44px;
  flex: none;
  font-size: var(--qz-fs-xs);
  font-weight: 700;
  color: var(--qz-text-3);
  letter-spacing: 0.06em;
}

/* 区块标题：不限宽，长标题正常横向排版，不逐字竖排 */
.color-tool__section-title {
  flex: 1;
  min-width: 0;
  font-size: var(--qz-fs-sm);
  font-weight: 700;
  color: var(--qz-text-2);
  line-height: 1.5;
  word-break: keep-all;
  overflow-wrap: break-word;
}

.color-tool__dot {
  display: inline-block;
  width: 14px;
  height: 14px;
  border-radius: 3px;
  border: 1px solid var(--qz-border-strong);
}

.color-tool__section {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.color-tool__section-head {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  justify-content: space-between;
}

.color-tool__swatches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: var(--qz-s2);
}

.color-tool__swatches--small {
  grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
}

.color-tool__swatch {
  position: relative;
  height: 54px;
  border-radius: var(--qz-r-sm);
  overflow: hidden;
  border: 1px solid var(--qz-border-strong);
}

.color-tool__swatch-hit {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  border: none;
  cursor: pointer;
  background: transparent;
  padding: 0;
}

.color-tool__swatch-hex {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
  opacity: 0.9;
}

.color-tool__swatch-del {
  position: absolute;
  top: 2px;
  right: 4px;
  border: none;
  background: transparent;
  color: var(--qz-text-3);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.color-tool__swatch:hover .color-tool__swatch-del {
  opacity: 1;
}
</style>
