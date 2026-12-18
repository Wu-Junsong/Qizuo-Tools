<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  CheckmarkOutline,
  FolderOpenOutline,
  NAlert,
  NButton,
  NEmpty,
  NIcon,
  NInput,
  NInputNumber,
  NRadioButton,
  NRadioGroup,
  NTag
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import {
  buildEsArgs,
  buildEverythingHealthUrl,
  buildEverythingUrl,
  diagnoseEsFailure,
  ES_ERROR_HINTS,
  formatSize,
  parseEsOutput,
  parseEverythingJson,
  type SearchHit
} from '@shared/toolkit/everything'

type Backend = 'sdk' | 'es' | 'http'

const ctx = useToolContext()
const toast = useToastStore()

const query = ref('')
const limit = ref(200)
const httpPort = ref(80)
const backend = ref<Backend>('sdk')
const esPath = ref<string | null>(null)
/** HTTP 后端是否已确认可用（探测过才知道，不能假定） */
const httpChecked = ref(false)
const httpAvailable = ref(false)
/** SDK 后端是否可用（DLL 存在 + Everything 在跑） */
const sdkAvailable = ref(false)
const probing = ref(false)
const searching = ref(false)
const error = ref('')
const hits = ref<SearchHit[]>([])
const lastQuery = ref('')
/** 命中的总条数（SDK 后端能给出总数，其余后端等于返回条数） */
const totalHits = ref(0)

/**
 * 探测 ES 命令行工具是否存在（只读探测，免授权弹窗）。
 * 注意：新版 Everything 安装包**不附带** es.exe，需要用户单独下载，
 * 所以「找不到 ES」是常态而不是故障。
 */
async function detectEs(): Promise<boolean> {
  try {
    const path = await ctx.process.which('es.exe')
    esPath.value = path
    return Boolean(path)
  } catch {
    esPath.value = null
    return false
  }
}

/** 主动探测 HTTP 服务器是否已开启（需要 localHttp 授权） */
async function detectHttp(): Promise<boolean> {
  try {
    const res = await ctx.localHttp.request({ url: buildEverythingHealthUrl(httpPort.value), timeoutMs: 3000 })
    httpAvailable.value = res.status === 200
  } catch {
    httpAvailable.value = false
  }
  httpChecked.value = true
  return httpAvailable.value
}

/**
 * 探测 SDK 后端：发一次极小的查询，看 Everything 主程序是否在跑。
 * 这需要 `everything` 能力授权（敏感），所以只在用户点「重新检测」时调用。
 */
async function detectSdk(): Promise<boolean> {
  try {
    const res = await ctx.everything.query({ search: 'zzzz-qizuo-probe', limit: 1 })
    sdkAvailable.value = res.hits.length >= 0
  } catch (err) {
    sdkAvailable.value = false
    // 权限未授予时不当作后端不可用，单独提示
    if (err instanceof Error && err.message.includes('权限')) {
      error.value = err.message
    }
  }
  return sdkAvailable.value
}

/**
 * 启动时探测可用的后端。
 * SDK 优先（免配置、免下载）；其次 ES（免授权）；最后 HTTP（要用户开服务）。
 */
onMounted(async () => {
  probing.value = true
  try {
    const hasEs = await detectEs()
    backend.value = hasEs ? 'es' : 'sdk'
  } finally {
    probing.value = false
  }
})

/** 端口变了，之前的探测结论作废 */
function onPortChange(): void {
  httpChecked.value = false
  httpAvailable.value = false
}

/** 手动重新探测当前后端 */
async function recheck(): Promise<void> {
  probing.value = true
  error.value = ''
  try {
    if (backend.value === 'sdk') {
      await detectSdk()
      if (!sdkAvailable.value) {
        error.value =
          'Everything SDK 不可用：请确认已安装并正在运行 Everything 主程序（SDK 通过 IPC 与它通信）。'
        return
      }
    } else if (backend.value === 'es') {
      const ok = await detectEs()
      if (!ok) {
        error.value =
          '仍未找到 es.exe。新版 Everything 安装包不附带它，请到 https://www.voidtools.com/downloads/ 单独下载「ES 命令行接口」并加入 PATH，或改用 HTTP 服务器。'
        return
      }
    } else {
      const ok = await detectHttp()
      if (!ok) {
        error.value = `端口 ${httpPort.value} 上没有响应。请在 Everything 中「选项 → HTTP 服务器」启用并确认端口（默认 80）。`
        return
      }
    }
  } finally {
    probing.value = false
  }
}

const backendLabel = computed(() => {
  if (backend.value === 'sdk') return 'Everything SDK'
  if (backend.value === 'es') return 'ES 命令行工具'
  if (backend.value === 'http') return `HTTP 服务器（端口 ${httpPort.value}）`
  return '未检测'
})

async function search(): Promise<void> {
  const keyword = query.value.trim()
  if (!keyword) {
    error.value = '请输入搜索关键词'
    return
  }
  searching.value = true
  error.value = ''
  hits.value = []
  try {
    if (backend.value === 'sdk') {
      const res = await ctx.everything.query({ search: keyword, limit: limit.value })
      sdkAvailable.value = true
      hits.value = res.hits.map((h) => ({
        path: h.path,
        name: h.name,
        folder: h.folder,
        size: h.size,
        modified: h.modified,
        type: h.type
      }))
      totalHits.value = res.total
    } else if (backend.value === 'es') {
      const result = await ctx.process.exec({
        command: 'es.exe',
        args: buildEsArgs(keyword, limit.value),
        timeoutMs: 30000
      })
      if (result.code !== 0) {
        const kind = diagnoseEsFailure(result.stderr, result.code)
        error.value =
          kind === 'not-running'
            ? ES_ERROR_HINTS.notRunning
            : `${ES_ERROR_HINTS.other}（退出码 ${result.code}）：${result.stderr || result.stdout}`.trim()
        return
      }
      hits.value = parseEsOutput(result.stdout).slice(0, limit.value)
      totalHits.value = hits.value.length
    } else {
      const url = buildEverythingUrl(httpPort.value, keyword, { limit: limit.value })
      const response = await ctx.localHttp.request({ url, timeoutMs: 8000 })
      if (response.status !== 200) {
        httpAvailable.value = false
        error.value = `Everything HTTP 服务器返回 ${response.status}。请确认已在 Everything 中「选项 → HTTP 服务器」启用，且端口与此处一致（当前 ${httpPort.value}）。`
        return
      }
      httpAvailable.value = true
      hits.value = parseEverythingJson(response.body).slice(0, limit.value)
      totalHits.value = hits.value.length
    }
    lastQuery.value = keyword
    if (hits.value.length === 0) {
      error.value = '没有找到匹配的文件'
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '查询失败'
  } finally {
    searching.value = false
  }
}

async function reveal(hit: SearchHit): Promise<void> {
  try {
    await ctx.file.revealInFolder(hit.path)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '无法定位文件')
  }
}

async function copyPath(hit: SearchHit): Promise<void> {
  const ok = await copyText(hit.path)
  if (ok) toast.success('已复制路径')
  else toast.error('复制失败')
}
</script>

<template>
  <div class="find-tool">
    <div class="find-tool__search">
      <n-input
        v-model:value="query"
        placeholder="输入文件名关键词，例如 report 2026"
        clearable
        aria-label="搜索关键词"
        @keyup.enter="search"
      />
      <n-button type="primary" :loading="searching" @click="search">搜索</n-button>
    </div>

    <div class="find-tool__status">
      <n-radio-group v-model:value="backend" size="small" class="find-tool__backend">
        <n-radio-button value="sdk">SDK</n-radio-button>
        <n-radio-button value="es">ES 命令行</n-radio-button>
        <n-radio-button value="http">HTTP 服务器</n-radio-button>
      </n-radio-group>
      <n-tag v-if="backend === 'sdk'" size="small" :bordered="false" :type="sdkAvailable ? 'success' : 'warning'">
        <template v-if="sdkAvailable" #icon>
          <n-icon :size="13" :component="CheckmarkOutline" />
        </template>
        {{ sdkAvailable ? 'SDK 已就绪' : 'SDK 未验证' }}
      </n-tag>
      <n-tag v-else-if="backend === 'es'" size="small" :bordered="false" :type="esPath ? 'success' : 'warning'">
        <template v-if="esPath" #icon>
          <n-icon :size="13" :component="CheckmarkOutline" />
        </template>
        {{ esPath ? 'ES 已就绪' : '未找到 es.exe' }}
      </n-tag>
      <n-tag
        v-else
        size="small"
        :bordered="false"
        :type="!httpChecked ? 'default' : httpAvailable ? 'success' : 'warning'"
      >
        {{ !httpChecked ? 'HTTP 未验证' : httpAvailable ? 'HTTP 已就绪' : 'HTTP 未开启' }}
      </n-tag>
      <span v-if="backend === 'es' && esPath" class="find-tool__backend-path" :title="esPath">{{ esPath }}</span>
      <n-input-number v-model:value="limit" size="tiny" :min="10" :max="1000" :step="50" class="find-tool__limit" />
      <n-input-number
        v-if="backend === 'http'"
        v-model:value="httpPort"
        size="tiny"
        :min="1"
        :max="65535"
        class="find-tool__port"
        @update:value="onPortChange"
      >
        <template #suffix>端口</template>
      </n-input-number>
      <n-button size="tiny" quaternary :loading="probing" @click="recheck">重新检测</n-button>
    </div>

    <!-- 只有「当前后端确实不可用」时才提示；ES 缺失本身是常态，不当成故障 -->
    <n-alert
      v-if="backend === 'sdk'"
      type="info"
      :bordered="false"
      title="SDK 后端直连 Everything 内存索引"
    >
      需已安装并正在运行 Everything 主程序；结果带大小、修改时间与类型，无需开启 HTTP 服务器、也无需下载 es.exe。
    </n-alert>
    <n-alert
      v-else-if="backend === 'es' && !esPath"
      type="info"
      :bordered="false"
      title="新版 Everything 安装包不附带 es.exe"
    >
      如需使用 ES 后端，请到 https://www.voidtools.com/downloads/ 单独下载「ES 命令行接口」并加入 PATH；
      或改用 SDK / HTTP 后端。
    </n-alert>

    <n-alert v-if="error" type="warning" :bordered="false" :title="error" />

    <div v-if="hits.length > 0" class="find-tool__results">
      <div class="find-tool__results-head">
        <span>
          「{{ lastQuery }}」共 {{ totalHits }} 条结果{{ totalHits > hits.length ? `（显示前 ${hits.length} 条）` : '' }} · 后端：{{ backendLabel }}
        </span>
      </div>
      <div v-for="hit in hits" :key="hit.path" class="find-tool__row">
        <div class="find-tool__row-main">
          <span class="find-tool__name" :title="hit.path">{{ hit.name }}</span>
          <span class="find-tool__folder" :title="hit.folder">{{ hit.folder }}</span>
        </div>
        <div class="find-tool__row-meta">
          <n-tag v-if="hit.type === 'folder'" size="tiny" :bordered="false">文件夹</n-tag>
          <span class="find-tool__size">{{ formatSize(hit.size) }}</span>
          <span v-if="hit.modified" class="find-tool__modified">{{ hit.modified }}</span>
          <n-button size="tiny" quaternary @click="reveal(hit)">
            <template #icon>
              <n-icon :size="13" :component="FolderOpenOutline" />
            </template>
            定位
          </n-button>
          <n-button size="tiny" quaternary @click="copyPath(hit)">复制路径</n-button>
        </div>
      </div>
    </div>

    <n-empty v-else-if="!searching" description="输入关键词开始搜索" class="find-tool__empty" />
  </div>
</template>

<style scoped>
.find-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.find-tool__search {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.find-tool__status {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.find-tool__backend-path {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  font-family: var(--qz-mono);
  word-break: break-all;
}

.find-tool__limit {
  width: 120px;
}

.find-tool__port {
  width: 150px;
}

.find-tool__results {
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  overflow: hidden;
}

.find-tool__results-head {
  padding: var(--qz-s2) var(--qz-s3);
  border-bottom: 1px solid var(--qz-border);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.find-tool__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s3);
  padding: 5px var(--qz-s3);
  font-size: var(--qz-fs-sm);
}

.find-tool__row:hover {
  background: var(--qz-surface-2);
}

.find-tool__row-main {
  display: flex;
  align-items: baseline;
  gap: var(--qz-s2);
  min-width: 0;
  flex: 1;
}

.find-tool__name {
  font-weight: 700;
  color: var(--qz-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 45%;
}

.find-tool__folder {
  color: var(--qz-text-3);
  font-size: var(--qz-fs-xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.find-tool__row-meta {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex: none;
  color: var(--qz-text-3);
  font-size: var(--qz-fs-xs);
}

.find-tool__empty {
  margin-top: var(--qz-s3);
}
</style>
