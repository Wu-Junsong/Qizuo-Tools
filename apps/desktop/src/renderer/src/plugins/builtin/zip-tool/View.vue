<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  CubeOutline,
  CheckmarkOutline,
  FolderOpenOutline,
  NAlert,
  NButton,
  NEmpty,
  NIcon,
  NInputNumber,
  NProgress,
  NSelect,
  NSwitch,
  NTabPane,
  NTabs,
  NTag
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import type { ProcessExecResult } from '@qizuo/plugin-sdk'
import {
  ARCHIVE_FORMATS,
  buildCompressCommand,
  buildExtractCommand,
  buildListCommand,
  formatSize,
  parseArchiveListing,
  type ArchiveEntry,
  type ArchiveFormat
} from '@shared/toolkit/archive'

const ctx = useToolContext()
const toast = useToastStore()

const tab = ref('compress')

/* ------------------------------ 环境检测 ------------------------------ */
/* ------------------------------ 进度与取消 ------------------------------ */
const progress = ref<{ percent: number; text: string } | null>(null)
const progressToken = ref('')

/**
 * 带进度地执行外部程序。
 *
 * 7-Zip 用 `-bsp1` 把百分比写进 stdout（形如 `94% + big.bin`，以 \r 覆盖刷新），
 * 宿主解析后由本插件轮询 `process.progress(token)` 读取。
 */
async function runWithProgress(
  command: string,
  args: string[],
  timeoutMs: number
): Promise<ProcessExecResult & { cancelled: boolean }> {
  const token = `zip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  progressToken.value = token
  progress.value = { percent: 0, text: '准备中…' }
  const timer = window.setInterval(() => {
    void ctx.process
      .progress(token)
      .then((state) => {
        if (state.running) {
          progress.value = {
            percent: state.percent >= 0 ? state.percent : 0,
            text: state.text || '处理中…'
          }
        }
      })
      .catch(() => undefined)
  }, 200)
  try {
    const result = await ctx.process.exec({ command, args, timeoutMs, progressToken: token })
    const state = await ctx.process.progress(token).catch(() => null)
    return { ...result, cancelled: Boolean(state?.cancelled) }
  } finally {
    window.clearInterval(timer)
  }
}

/** 取消当前正在进行的压缩 / 解压 */
async function cancelRun(): Promise<void> {
  if (!progressToken.value) return
  try {
    await ctx.process.cancel(progressToken.value)
    toast.info('已请求取消')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '取消失败')
  }
}
const sevenZipPath = ref<string | null>(null)
const sevenZipMissing = ref(false)
/** 检测失败的具体原因（权限被拒 / 调用异常），与「未安装」区分开 */
const detectError = ref('')
const detecting = ref(false)

async function detectSevenZip(): Promise<void> {
  detecting.value = true
  detectError.value = ''
  try {
    sevenZipPath.value = await ctx.process.which('7z.exe')
    sevenZipMissing.value = !sevenZipPath.value
  } catch (err) {
    sevenZipPath.value = null
    sevenZipMissing.value = true
    detectError.value = err instanceof Error ? err.message : '检测 7-Zip 失败'
  } finally {
    detecting.value = false
  }
}

onMounted(() => {
  void detectSevenZip()
})

/* -------------------------------- 压缩 -------------------------------- */
const format = ref<ArchiveFormat>('zip')
const level = ref(5)
const includeHidden = ref(false)
const sources = ref<string[]>([])
const outputPath = ref('')
const busy = ref(false)
const error = ref('')
const log = ref('')

const formatOptions = ARCHIVE_FORMATS.map((f) => ({ label: f.label, value: f.value }))

const totalSize = ref(0)

async function chooseSources(): Promise<void> {
  error.value = ''
  try {
    const picked = await ctx.file.selectPaths({
      includeDirectories: true,
      multiple: true,
      filters: [{ name: '全部文件', extensions: ['*'] }]
    })
    if (picked.length === 0) return
    sources.value = picked.map((p) => p.path)
    totalSize.value = picked.reduce((sum, p) => sum + (p.isDirectory ? 0 : p.size), 0)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择文件失败'
  }
}

async function chooseOutput(): Promise<void> {
  error.value = ''
  try {
    const info = ARCHIVE_FORMATS.find((f) => f.value === format.value)
    const path = await ctx.file.chooseSavePath({
      suggestedName: `archive.${info?.ext ?? 'zip'}`,
      filters: [{ name: info?.label ?? '压缩包', extensions: [info?.ext ?? 'zip'] }]
    })
    if (path) outputPath.value = path
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择保存位置失败'
  }
}

async function compress(): Promise<void> {
  error.value = ''
  log.value = ''
  if (sources.value.length === 0) {
    error.value = '请先选择要压缩的文件或文件夹'
    return
  }
  if (!outputPath.value) {
    error.value = '请先选择压缩包的保存位置'
    return
  }
  busy.value = true
  try {
    const cmd = buildCompressCommand(outputPath.value, sources.value, {
      format: format.value,
      level: level.value,
      includeHidden: includeHidden.value,
      depth: 0
    })
    const result = await runWithProgress(cmd.command, cmd.args, 600000)
    log.value = result.stdout || result.stderr
    if (result.code === 0) {
      toast.success('压缩完成')
      outputPath.value = ''
    } else if (result.cancelled) {
      error.value = '已取消压缩'
    } else {
      error.value = `压缩失败（退出码 ${result.code}）\n${result.stderr || result.stdout}`
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '压缩失败'
  } finally {
    busy.value = false
    progress.value = null
  }
}

/* -------------------------------- 解压 -------------------------------- */
const extractArchive = ref('')
const extractDir = ref('')

async function chooseArchive(): Promise<void> {
  error.value = ''
  try {
    const picked = await ctx.file.selectPaths({
      multiple: false,
      filters: [{ name: '压缩包', extensions: ['zip', '7z', 'rar', 'tar', 'gz', 'bz2', 'xz'] }]
    })
    const first = picked[0]
    if (first) extractArchive.value = first.path
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择压缩包失败'
  }
}

async function chooseExtractDir(): Promise<void> {
  try {
    const dir = await ctx.file.openDirectory()
    if (dir) extractDir.value = dir.path
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择目录失败'
  }
}

async function extract(): Promise<void> {
  error.value = ''
  log.value = ''
  if (!extractArchive.value) {
    error.value = '请先选择压缩包'
    return
  }
  if (!extractDir.value) {
    error.value = '请先选择解压目标目录'
    return
  }
  busy.value = true
  try {
    const cmd = buildExtractCommand(extractArchive.value, extractDir.value)
    const result = await runWithProgress(cmd.command, cmd.args, 600000)
    log.value = result.stdout || result.stderr
    if (result.code === 0) {
      toast.success('解压完成')
    } else if (result.cancelled) {
      error.value = '已取消解压'
    } else {
      error.value = `解压失败（退出码 ${result.code}）\n${result.stderr || result.stdout}`
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '解压失败'
  } finally {
    busy.value = false
    progress.value = null
  }
}

/* ------------------------------- 查看内容 ------------------------------- */
const listArchive = ref('')
const listing = ref<ArchiveEntry[]>([])

async function chooseListArchive(): Promise<void> {
  error.value = ''
  try {
    const picked = await ctx.file.selectPaths({
      multiple: false,
      filters: [{ name: '压缩包', extensions: ['zip', '7z', 'rar', 'tar', 'gz', 'bz2', 'xz'] }]
    })
    const first = picked[0]
    if (!first) return
    listArchive.value = first.path
    await loadListing(first.path)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '读取压缩包失败'
  }
}

async function loadListing(path: string): Promise<void> {
  busy.value = true
  try {
    const cmd = buildListCommand(path)
    const result = await ctx.process.exec({ command: cmd.command, args: cmd.args, timeoutMs: 120000 })
    listing.value = parseArchiveListing(result.stdout, path)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '读取压缩包失败'
  } finally {
    busy.value = false
  }
}

const listingSize = computed(() => listing.value.reduce((sum, e) => sum + e.size, 0))
</script>

<template>
  <div class="zip-tool">
    <div class="zip-tool__status">
      <n-tag v-if="sevenZipPath" size="small" :bordered="false" type="success">
        <template #icon>
          <n-icon :size="13" :component="CheckmarkOutline" />
        </template>
        7-Zip 已就绪
      </n-tag>
      <n-tag v-else-if="detecting" size="small" :bordered="false" type="info">正在检测 7-Zip…</n-tag>
      <n-tag v-else size="small" :bordered="false" type="warning">未检测到 7-Zip</n-tag>
      <span v-if="sevenZipPath" class="zip-tool__status-path" :title="sevenZipPath">
        {{ sevenZipPath }}
      </span>
      <n-button
        size="tiny"
        quaternary
        :loading="detecting"
        @click="detectSevenZip"
      >
        重新检测
      </n-button>
    </div>

    <n-alert
      v-if="sevenZipMissing && detectError"
      type="warning"
      :bordered="false"
      title="检测 7-Zip 时出错"
    >
      {{ detectError }}
    </n-alert>
    <n-alert
      v-else-if="sevenZipMissing"
      type="warning"
      :bordered="false"
      title="内置 7-Zip 缺失且本机也未安装：请重新安装应用，或到 https://7-zip.org 下载安装 7-Zip 后重试"
    />

    <n-tabs v-model:value="tab" type="line" animated>
      <n-tab-pane name="compress" tab="压缩">
        <div class="zip-tool__row">
          <n-button size="small" secondary @click="chooseSources">
            <template #icon>
              <n-icon :size="15" :component="FolderOpenOutline" />
            </template>
            选择文件 / 文件夹
          </n-button>
          <span class="zip-tool__hint">
            {{ sources.length > 0 ? `已选 ${sources.length} 项` : '未选择' }}
            <template v-if="sources.length > 0">（合计 {{ formatSize(totalSize) }}）</template>
          </span>
        </div>

        <div class="zip-tool__grid">
          <label class="zip-tool__field">
            <span>压缩格式</span>
            <n-select v-model:value="format" size="small" :options="formatOptions" />
          </label>
          <label class="zip-tool__field">
            <span>压缩级别（0 存储 ~ 9 极限）</span>
            <n-input-number v-model:value="level" size="small" :min="0" :max="9" />
          </label>
          <label class="zip-tool__field zip-tool__field--inline">
            <span>包含隐藏文件</span>
            <n-switch v-model:value="includeHidden" size="small" />
          </label>
        </div>

        <div class="zip-tool__row">
          <n-button size="small" secondary @click="chooseOutput">选择保存位置</n-button>
          <span class="zip-tool__hint" :title="outputPath">{{ outputPath || '未选择' }}</span>
        </div>

        <div v-if="busy && progress" class="zip-tool__progress">
          <n-progress type="line" processing :percentage="progress.percent" :show-indicator="false" />
          <span class="zip-tool__progress-text">{{ progress.text }}</span>
          <n-button size="tiny" quaternary @click="cancelRun">取消</n-button>
        </div>
        <n-button type="primary" :disabled="sevenZipMissing" :loading="busy" @click="compress">
          <template #icon>
            <n-icon :size="15" :component="CubeOutline" />
          </template>
          开始压缩
        </n-button>
      </n-tab-pane>

      <n-tab-pane name="extract" tab="解压">
        <div class="zip-tool__row">
          <n-button size="small" secondary @click="chooseArchive">选择压缩包</n-button>
          <span class="zip-tool__hint" :title="extractArchive">{{ extractArchive || '未选择' }}</span>
        </div>
        <div class="zip-tool__row">
          <n-button size="small" secondary @click="chooseExtractDir">选择解压目录</n-button>
          <span class="zip-tool__hint" :title="extractDir">{{ extractDir || '未选择' }}</span>
        </div>
        <div v-if="busy && progress" class="zip-tool__progress">
          <n-progress type="line" processing :percentage="progress.percent" :show-indicator="false" />
          <span class="zip-tool__progress-text">{{ progress.text }}</span>
          <n-button size="tiny" quaternary @click="cancelRun">取消</n-button>
        </div>
        <n-button type="primary" :disabled="sevenZipMissing" :loading="busy" @click="extract">
          开始解压
        </n-button>
      </n-tab-pane>

      <n-tab-pane name="list" tab="查看内容">
        <div class="zip-tool__row">
          <n-button size="small" secondary @click="chooseListArchive">选择压缩包</n-button>
          <span class="zip-tool__hint" :title="listArchive">{{ listArchive || '未选择' }}</span>
        </div>
        <div v-if="listing.length > 0" class="zip-tool__list">
          <div class="zip-tool__list-head">
            <span>共 {{ listing.length }} 项 · 原始大小 {{ formatSize(listingSize) }}</span>
          </div>
          <div v-for="(item, i) in listing" :key="`${item.path}-${i}`" class="zip-tool__list-row">
            <span class="zip-tool__list-name" :title="item.path">{{ item.path }}</span>
            <span class="zip-tool__list-size">{{ item.folder ? '—' : formatSize(item.size) }}</span>
          </div>
        </div>
        <n-empty v-else description="选择一个压缩包查看内容" class="zip-tool__empty" />
      </n-tab-pane>
    </n-tabs>

    <n-alert v-if="error" type="error" :bordered="false" :title="error" class="zip-tool__error" />
    <pre v-if="log" class="zip-tool__log">{{ log }}</pre>
  </div>
</template>

<style scoped>
.zip-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.zip-tool__status {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.zip-tool__status-path {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  font-family: var(--qz-mono);
  word-break: break-all;
}

.zip-tool__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
  margin-bottom: var(--qz-s2);
}

.zip-tool__hint {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
  word-break: break-all;
  min-width: 0;
}

.zip-tool__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: var(--qz-s3);
  margin-bottom: var(--qz-s3);
}

.zip-tool__field {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.zip-tool__field--inline {
  justify-content: space-between;
}

.zip-tool__list {
  margin-top: var(--qz-s2);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  overflow: hidden;
}

.zip-tool__list-head {
  padding: var(--qz-s2) var(--qz-s3);
  border-bottom: 1px solid var(--qz-border);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.zip-tool__list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
  padding: 3px var(--qz-s3);
  font-size: var(--qz-fs-sm);
}

.zip-tool__list-row:hover {
  background: var(--qz-surface-2);
}

.zip-tool__list-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--qz-mono);
  color: var(--qz-text);
}

.zip-tool__list-size {
  flex: none;
  color: var(--qz-text-3);
}

.zip-tool__empty {
  margin-top: var(--qz-s3);
}

.zip-tool__error {
  margin-top: var(--qz-s2);
}

.zip-tool__progress {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.zip-tool__progress :deep(.n-progress) {
  flex: 1 1 auto;
}

.zip-tool__progress-text {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  font-family: var(--qz-mono);
  white-space: nowrap;
}

.zip-tool__log {  max-height: 220px;
  overflow: auto;
  margin: 0;
  padding: var(--qz-s2) var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface-2);
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-2);
  white-space: pre-wrap;
}


.n-switch{
  justify-content: unset;
}
</style>
