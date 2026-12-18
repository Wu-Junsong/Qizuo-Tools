<script setup lang="ts">
import { computed, ref } from 'vue'
import { MSG } from '@qizuo/plugin-sdk'
import { NButton, NInput } from '@qizuo/ui'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'

const input = ref('')
const output = ref('')
const error = ref('')
const toast = useToastStore()

const charCount = computed(() => (input.value.length > 0 ? `${input.value.length} 字符` : ''))

function format(minify: boolean): void {
  error.value = ''
  if (!input.value.trim()) {
    output.value = ''
    error.value = '请输入 JSON 内容'
    return
  }
  try {
    const parsed: unknown = JSON.parse(input.value)
    output.value = minify ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2)
  } catch (err) {
    output.value = ''
    error.value = `JSON 格式有误：${err instanceof Error ? err.message : String(err)}`
  }
}

async function copy(): Promise<void> {
  if (!output.value) return
  const ok = await copyText(output.value)
  if (ok) toast.success('已复制结果')
  else toast.error(MSG.COPY_FAILED)
}

function reset(): void {
  input.value = ''
  output.value = ''
  error.value = ''
}
</script>

<template>
  <div class="json-tool">
    <div class="json-tool__bar">
      <div class="json-tool__actions">
        <n-button type="primary" size="small" @click="format(false)">格式化</n-button>
        <n-button size="small" @click="format(true)">压缩</n-button>
        <n-button size="small" :disabled="!output" @click="copy">复制结果</n-button>
        <n-button size="small" quaternary @click="reset">清空</n-button>
      </div>
      <span class="qz-hint">{{ charCount }}</span>
    </div>

    <div class="json-tool__panes">
      <div class="json-tool__pane">
        <span class="json-tool__label">输入</span>
        <n-input
          v-model:value="input"
          class="json-tool__textarea"
          type="textarea"
          :autosize="{ minRows: 14, maxRows: 24 }"
          spellcheck="false"
          placeholder='粘贴 JSON，例如 {"name":"Qizuo","tools":[1,2,3]}'
          aria-label="JSON 输入"
        />
      </div>
      <div class="json-tool__pane">
        <span class="json-tool__label">结果</span>
        <n-input
          :value="output"
          class="json-tool__textarea"
          type="textarea"
          readonly
          :autosize="{ minRows: 14, maxRows: 24 }"
          spellcheck="false"
          placeholder="格式化或压缩后的结果会显示在这里"
          aria-label="JSON 结果"
        />
      </div>
    </div>

    <p v-if="error" class="qz-error-text" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.json-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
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
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
  font-weight: 600;
}

.json-tool__textarea :deep(textarea) {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-md);
  line-height: 1.55;
}

@media (max-width: 900px) {
  .json-tool__panes {
    grid-template-columns: 1fr;
  }
}
</style>
