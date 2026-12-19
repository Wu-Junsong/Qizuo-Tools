<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CodeSlashOutline,
  CopyOutline,
  NAlert,
  NButton,
  NIcon,
  NInput,
  NSelect,
  NTabPane,
  NTabs,
  NTag
} from '@qizuo/ui'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import {
  buildQueryString,
  decodeUrlText,
  encodeUrlText,
  parseUrl,
  type UrlEncodeMode,
  type UrlQueryParam
} from '@shared/toolkit/url'

const toast = useToastStore()

const tab = ref('codec')

/* -------------------------------- 编解码 -------------------------------- */
const codecInput = ref('')
const codecMode = ref<UrlEncodeMode>('component')
const codecOutput = ref('')
const codecError = ref('')

const codecModeOptions = [
  { label: 'encodeURIComponent（转义最彻底）', value: 'component' },
  { label: 'encodeURI（保留 : / ? # 等）', value: 'uri' }
]

function runEncode(): void {
  codecError.value = ''
  if (!codecInput.value) {
    codecError.value = '请输入要编码的内容'
    codecOutput.value = ''
    return
  }
  codecOutput.value = encodeUrlText(codecInput.value, codecMode.value)
}

function runDecode(): void {
  codecError.value = ''
  if (!codecInput.value) {
    codecError.value = '请输入要解码的内容'
    codecOutput.value = ''
    return
  }
  const r = decodeUrlText(codecInput.value, codecMode.value)
  codecOutput.value = r.text
  codecError.value = r.error
}

function swap(): void {
  const next = codecOutput.value
  codecInput.value = next
  codecOutput.value = ''
  codecError.value = ''
}

/* ------------------------------- URL 解析 ------------------------------- */
const urlInput = ref('')
const params = ref<UrlQueryParam[]>([])

const parsed = computed(() => parseUrl(urlInput.value))

const parsedRows = computed(() => {
  const r = parsed.value
  if (!r.valid) return []
  return [
    { label: '协议', value: r.protocol },
    { label: '主机', value: r.host },
    { label: '端口', value: r.port || '（默认）' },
    { label: '路径', value: r.pathname },
    { label: '查询串', value: r.queryString || '（无）' },
    { label: '锚点', value: r.hash || '（无）' }
  ]
})

const rebuiltQuery = computed(() => buildQueryString(params.value, { prefix: true }))

function applyParsed(): void {
  const r = parsed.value
  if (!r.valid) {
    params.value = []
    return
  }
  params.value = r.params.map((p) => ({ key: p.key, value: p.value }))
}

function addParam(): void {
  params.value = [...params.value, { key: '', value: '' }]
}

function removeParam(index: number): void {
  params.value = params.value.filter((_, i) => i !== index)
}

async function copy(value: string, label: string): Promise<void> {
  if (!value) return
  const ok = await copyText(value)
  if (ok) toast.success(`已复制${label}`)
  else toast.error('复制失败')
}
</script>

<template>
  <div class="url-tool">
    <n-tabs v-model:value="tab" type="line" animated>
      <n-tab-pane name="codec" tab="编解码">
        <div class="url-tool__row">
          <n-select
            v-model:value="codecMode"
            class="url-tool__mode"
            size="small"
            :options="codecModeOptions"
          />
        </div>
        <n-input
          v-model:value="codecInput"
          type="textarea"
          :autosize="{ minRows: 5, maxRows: 10 }"
          spellcheck="false"
          placeholder="输入待编码 / 解码的文本"
          aria-label="编解码输入"
        />
        <div class="url-tool__actions">
          <n-button type="primary" size="small" @click="runEncode">编码</n-button>
          <n-button size="small" @click="runDecode">解码</n-button>
          <n-button size="small" quaternary @click="swap">互换</n-button>
          <n-button
            size="small"
            quaternary
            :disabled="!codecOutput"
            @click="copy(codecOutput, '结果')"
          >
            <template #icon>
              <n-icon :size="15" :component="CopyOutline" />
            </template>
            复制结果
          </n-button>
        </div>
        <n-alert v-if="codecError" type="warning" :bordered="false" :title="codecError" />
        <n-input
          v-if="codecOutput"
          :value="codecOutput"
          type="textarea"
          read-only
          class="url-tool__output"
          :autosize="{ minRows: 4, maxRows: 10 }"
          aria-label="编解码结果"
        />
      </n-tab-pane>

      <n-tab-pane name="parse" tab="URL 解析">
        <n-input
          v-model:value="urlInput"
          placeholder="粘贴完整 URL，例如 https://example.com/a?x=1&y=2#frag"
          clearable
          aria-label="URL 输入"
          @update:value="applyParsed"
        />
        <div v-if="parsed.valid" class="url-tool__grid">
          <div v-for="row in parsedRows" :key="row.label" class="url-tool__cell">
            <span class="url-tool__cell-label">{{ row.label }}</span>
            <span class="url-tool__cell-value">{{ row.value }}</span>
          </div>
        </div>
        <n-alert v-else-if="urlInput" type="warning" :bordered="false" :title="parsed.error" />

        <div class="url-tool__section">
          <div class="url-tool__section-head">
            <span class="url-tool__section-title">
              <n-icon :size="15" :component="CodeSlashOutline" />
              查询参数
            </span>
            <n-button size="tiny" quaternary @click="addParam">添加一行</n-button>
          </div>
          <div v-if="params.length === 0" class="url-tool__empty">暂无参数</div>
          <div v-for="(p, i) in params" :key="i" class="url-tool__param">
            <n-input v-model:value="p.key" size="small" placeholder="参数名" />
            <n-input v-model:value="p.value" size="small" placeholder="参数值" />
            <n-button size="tiny" quaternary @click="removeParam(i)">删除</n-button>
          </div>
          <div v-if="params.length > 0" class="url-tool__query">
            <n-tag size="small" :bordered="false" type="info">生成的查询串</n-tag>
            <code class="url-tool__query-text">{{ rebuiltQuery }}</code>
            <n-button size="tiny" quaternary @click="copy(rebuiltQuery, '查询串')">复制</n-button>
          </div>
        </div>
      </n-tab-pane>
    </n-tabs>
  </div>
</template>

<style scoped>
.url-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.url-tool__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  padding-bottom: 7px;
}

.url-tool__mode {
  max-width: 320px;
}

.url-tool__actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
  padding-top: 7px;
}

.url-tool__output {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
}

.url-tool__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: var(--qz-s2);
  margin-top: var(--qz-s3);
}

.url-tool__cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--qz-s2) var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-sm);
  background: var(--qz-surface);
}

.url-tool__cell-label {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
}

.url-tool__cell-value {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text);
  word-break: break-all;
}

.url-tool__section {
  margin-top: var(--qz-s4);
  padding-top: var(--qz-s3);
  border-top: 1px solid var(--qz-border);
}

.url-tool__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
}

.url-tool__section-title {
  display: inline-flex;
  align-items: center;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-md);
  font-weight: 700;
  color: var(--qz-text);
}

.url-tool__empty {
  padding: var(--qz-s3) 0;
  color: var(--qz-text-3);
  font-size: var(--qz-fs-sm);
}

.url-tool__param {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto;
  align-items: center;
  gap: var(--qz-s2);
  margin-top: var(--qz-s2);
}

.url-tool__query {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  margin-top: var(--qz-s3);
  flex-wrap: wrap;
}

.url-tool__query-text {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text);
  word-break: break-all;
}
</style>
