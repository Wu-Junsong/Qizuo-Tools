<script setup lang="ts">
import { ref } from 'vue'
import { CopyOutline, ImageOutline, RefreshOutline, SaveOutline, NAlert, NButton, NEmpty, NIcon } from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import { dataUrlToBytes } from '@/utils/image-bytes'

const ctx = useToolContext()
const toast = useToastStore()

/** 微信式交互截图的框选结果（PNG dataURL）；null = 未截 / 取消 */
const result = ref<string | null>(null)
const capturing = ref(false)
const copying = ref(false)
const saving = ref(false)
const error = ref('')

/** 发起交互截图：覆盖层上框选，确定后返回所选区域并自动复制到剪贴板 */
async function start(): Promise<void> {
  capturing.value = true
  error.value = ''
  try {
    const dataUrl = await ctx.screenColor.capture()
    if (dataUrl) {
      result.value = dataUrl
      await doCopy('截图完成，已自动复制到剪贴板')
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '截屏失败'
  } finally {
    capturing.value = false
  }
}

async function doCopy(msg: string): Promise<void> {
  if (!result.value) return
  copying.value = true
  try {
    await ctx.clipboard.writeImage(result.value)
    toast.success(msg)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '复制失败'
  } finally {
    copying.value = false
  }
}

async function copy(): Promise<void> {
  await doCopy('已复制到剪贴板')
}

function timestamp(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function save(): Promise<void> {
  if (!result.value) return
  saving.value = true
  try {
    const path = await ctx.file.saveFile({
      suggestedName: `截图-${timestamp()}.png`,
      data: dataUrlToBytes(result.value),
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    })
    if (path) toast.success(`已保存：${path}`)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="shot-tool">
    <div class="shot-tool__actions">
      <n-button type="primary" :loading="capturing" @click="start">
        <template #icon>
          <n-icon :size="15" :component="ImageOutline" />
        </template>
        开始截图
      </n-button>
      <span class="shot-tool__hint">
        全部屏幕变灰后拖出框选区，可直接标注（图形 / 画笔 / 文字 / 马赛克，Ctrl+Z 撤销）；按 √ 确认（Esc 取消）
      </span>
    </div>

    <n-alert v-if="error" type="warning" :bordered="false" :title="error" />

    <template v-if="result">
      <img :src="result" class="shot-tool__preview" alt="截图结果" draggable="false" />
      <div class="shot-tool__actions">
        <n-button type="primary" size="small" :loading="copying" @click="copy">
          <template #icon>
            <n-icon :size="14" :component="CopyOutline" />
          </template>
          复制
        </n-button>
        <n-button size="small" secondary :loading="saving" @click="save">
          <template #icon>
            <n-icon :size="14" :component="SaveOutline" />
          </template>
          保存
        </n-button>
        <n-button size="small" quaternary @click="start">
          <template #icon>
            <n-icon :size="14" :component="RefreshOutline" />
          </template>
          再截一张
        </n-button>
      </div>
    </template>

    <n-empty v-else-if="!capturing" description="点击「开始截图」，在变灰的屏幕上框选区域" class="shot-tool__empty" />
  </div>
</template>

<style scoped>
.shot-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.shot-tool__actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.shot-tool__hint {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
}

.shot-tool__preview {
  max-width: 100%;
  max-height: 40vh;
  object-fit: contain;
  align-self: center;
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
}

.shot-tool__empty {
  margin-top: var(--qz-s3);
}
</style>
