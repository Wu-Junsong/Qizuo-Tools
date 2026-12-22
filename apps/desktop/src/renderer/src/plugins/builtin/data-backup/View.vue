<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  SaveOutline,
  CheckmarkOutline,
  FolderOpenOutline,
  NAlert,
  NButton,
  NIcon,
  NProgress,
  NTag
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import type { ProcessExecResult } from '@qizuo/plugin-sdk'
import { buildCompressCommand } from '@shared/toolkit/archive'
import { backupDateFolderName, joinUnder, planBackup } from '@shared/toolkit/backup'

const ctx = useToolContext()
const toast = useToastStore()

/* ------------------------------ 环境检测 ------------------------------ */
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

/* ------------------------------ 进度与取消 ------------------------------ */
const progress = ref<{ percent: number; text: string } | null>(null)
const progressToken = ref('')

/**
 * 带进度地执行外部程序。
 *
 * 7-Zip 用 `-bsp1` 把百分比写进 stdout，宿主解析后由本插件轮询
 * `process.progress(token)` 读取。
 */
async function runWithProgress(
  command: string,
  args: string[],
  timeoutMs: number
): Promise<ProcessExecResult & { cancelled: boolean }> {
  const token = `backup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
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

/** 取消当前正在进行的备份压缩 */
async function cancelRun(): Promise<void> {
  if (!progressToken.value) return
  try {
    await ctx.process.cancel(progressToken.value)
    toast.info('已请求取消')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '取消失败')
  }
}

/* ------------------------------ 选择路径 ------------------------------ */
const sourceDir = ref('')
const targetDir = ref('')
const busy = ref(false)
const error = ref('')
const resultPath = ref('')

async function chooseSource(): Promise<void> {
  error.value = ''
  try {
    const picked = await ctx.file.selectPaths({ includeDirectories: true, multiple: false })
    const first = picked[0]
    if (first) sourceDir.value = first.path
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择文件夹失败'
  }
}

async function chooseTarget(): Promise<void> {
  error.value = ''
  try {
    const dir = await ctx.file.openDirectory()
    if (dir) targetDir.value = dir.path
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择目标文件夹失败'
  }
}

/** 目标目录下今天的日期子文件夹预览（仅展示用途，落盘以点击时刻为准） */
const targetHint = computed(() =>
  targetDir.value ? joinUnder(targetDir.value, backupDateFolderName(new Date())) : ''
)

/* ------------------------------ 开始备份 ------------------------------ */
async function startBackup(): Promise<void> {
  error.value = ''
  resultPath.value = ''
  if (!sourceDir.value) {
    error.value = '请先选择要备份的文件夹'
    return
  }
  if (!targetDir.value) {
    error.value = '请先选择备份保存到的目标文件夹'
    return
  }
  busy.value = true
  try {
    // 1) 目标目录下建「年月日」子文件夹（当天复用；已存在时幂等）
    const now = new Date()
    const dateDir = joinUnder(targetDir.value, backupDateFolderName(now))
    await ctx.file.ensureDirectory(dateDir)
    // 2) 读日期子文件夹里已有的文件名，同一时刻的多次备份靠序号防覆盖
    const entries = await ctx.file.listDirectory({ path: dateDir })
    const existing = entries.filter((e) => !e.isDirectory).map((e) => e.name)
    const plan = planBackup({
      targetDir: targetDir.value,
      sourcePath: sourceDir.value,
      date: now,
      existingNames: existing
    })
    // 3) 内置 7-Zip 压缩成 zip（通用格式，含隐藏文件，完整备份）
    const cmd = buildCompressCommand(plan.zipPath, [sourceDir.value], {
      format: 'zip',
      level: 5,
      includeHidden: true,
      depth: 0
    })
    const result = await runWithProgress(cmd.command, cmd.args, 600000)
    if (result.code === 0) {
      resultPath.value = plan.zipPath
      toast.success('备份完成')
    } else if (result.cancelled) {
      error.value = '已取消备份'
    } else {
      error.value = `备份失败（退出码 ${result.code}）\n${result.stderr || result.stdout}`
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '备份失败'
  } finally {
    busy.value = false
    progress.value = null
  }
}

/** 在文件管理器中定位本次备份的 zip */
async function revealResult(): Promise<void> {
  try {
    await ctx.file.revealInFolder(resultPath.value)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '打开文件夹失败')
  }
}
</script>

<template>
  <div class="data-backup">
    <div class="data-backup__status">
      <n-tag v-if="sevenZipPath" size="small" :bordered="false" type="success">
        <template #icon>
          <n-icon :size="13" :component="CheckmarkOutline" />
        </template>
        7-Zip 已就绪
      </n-tag>
      <n-tag v-else-if="detecting" size="small" :bordered="false" type="info">正在检测 7-Zip…</n-tag>
      <n-tag v-else size="small" :bordered="false" type="warning">未检测到 7-Zip</n-tag>
      <span v-if="sevenZipPath" class="data-backup__status-path" :title="sevenZipPath">
        {{ sevenZipPath }}
      </span>
      <n-button size="tiny" quaternary :loading="detecting" @click="detectSevenZip">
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

    <div class="data-backup__row">
      <n-button size="small" secondary @click="chooseSource">
        <template #icon>
          <n-icon :size="15" :component="FolderOpenOutline" />
        </template>
        选择要备份的文件夹
      </n-button>
      <span class="data-backup__hint" :title="sourceDir">{{ sourceDir || '未选择' }}</span>
    </div>

    <div class="data-backup__row">
      <n-button size="small" secondary @click="chooseTarget">
        <template #icon>
          <n-icon :size="15" :component="FolderOpenOutline" />
        </template>
        选择备份目标文件夹
      </n-button>
      <span class="data-backup__hint" :title="targetDir">{{ targetDir || '未选择' }}</span>
    </div>

    <n-alert v-if="targetHint" type="info" :bordered="false" class="data-backup__preview">
      备份将保存到
      <span class="data-backup__mono">{{ targetHint }}</span>
      下，命名为「源文件夹名-年月日-时分秒.zip」；同一天复用该日期文件夹，重名自动追加序号。
    </n-alert>

    <div v-if="busy && progress" class="data-backup__progress">
      <n-progress type="line" processing :percentage="progress.percent" :show-indicator="false" />
      <span class="data-backup__progress-text">{{ progress.text }}</span>
      <n-button size="tiny" quaternary @click="cancelRun">取消</n-button>
    </div>

    <n-button type="primary" :disabled="sevenZipMissing" :loading="busy" @click="startBackup">
      <template #icon>
        <n-icon :size="15" :component="SaveOutline" />
      </template>
      开始备份
    </n-button>

    <n-alert
      v-if="resultPath"
      type="success"
      :bordered="false"
      title="备份完成"
      class="data-backup__result"
    >
      <div class="data-backup__result-row">
        <span class="data-backup__result-path" :title="resultPath">{{ resultPath }}</span>
        <n-button size="tiny" quaternary @click="revealResult">在文件夹中显示</n-button>
      </div>
    </n-alert>

    <n-alert v-if="error" type="error" :bordered="false" :title="error" class="data-backup__error" />
  </div>
</template>

<style scoped>
.data-backup {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.data-backup__status {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.data-backup__status-path {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  font-family: var(--qz-mono);
  word-break: break-all;
}

.data-backup__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.data-backup__hint {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
  word-break: break-all;
  min-width: 0;
  flex: 1;
}

.data-backup__mono {
  font-family: var(--qz-mono);
}

.data-backup__progress {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.data-backup__progress :deep(.n-progress) {
  flex: 1 1 auto;
}

.data-backup__progress-text {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  font-family: var(--qz-mono);
  white-space: nowrap;
}

.data-backup__result-row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
}

.data-backup__result-path {
  flex: 1;
  min-width: 0;
  word-break: break-all;
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
}

.data-backup__preview :deep(.n-alert__content) {
  font-size: var(--qz-fs-sm);
}
</style>
