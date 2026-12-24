<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  NAlert,
  NButton,
  NRadioButton,
  NRadioGroup,
  NSpin,
  NSwitch,
  NTag
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import type { RecordFileItem, RecordRegionSelection, RecordSourceInfo } from '@qizuo/plugin-sdk'
import { arrayBufferToBase64, formatRecordDuration, formatRecordSize, regionRectToCrop } from '@shared/toolkit/record'

const ctx = useToolContext()
const toast = useToastStore()

/* ─────────────────────────── 模式与录制源 ─────────────────────────── */
type Mode = 'screen' | 'region' | 'window'
const MODES: Array<{ key: Mode; label: string }> = [
  { key: 'screen', label: '全屏' },
  { key: 'region', label: '区域' },
  { key: 'window', label: '窗口' }
]

const mode = ref<Mode>('screen')

function setMode(value: string): void {
  if (value === 'screen' || value === 'region' || value === 'window') {
    mode.value = value
  }
}
const screenSources = ref<RecordSourceInfo[]>([])
const windowSources = ref<RecordSourceInfo[]>([])
const sourcesLoaded = { screen: false, window: false }
const loadingSources = ref(false)
const selectedSourceId = ref('')
const pickingRegion = ref(false)
/** 区域模式的选择结果（含屏幕源 id 与框选矩形） */
const region = ref<RecordRegionSelection | null>(null)

const sources = computed(() => (mode.value === 'window' ? windowSources.value : screenSources.value))
const canStart = computed(() => {
  if (recording.value) return false
  if (mode.value === 'region') return region.value !== null
  return selectedSourceId.value !== ''
})

watch(mode, (next) => {
  if (next !== 'region' && !sourcesLoaded[next]) void loadSources(next)
})

onMounted(() => {
  // 默认全屏模式：进页面就拉取显示器列表
  void loadSources('screen')
  void loadList()
})

async function loadSources(kind: 'screen' | 'window'): Promise<void> {
  loadingSources.value = true
  error.value = ''
  try {
    const res = await window.qizuo?.record.getSources([kind], { width: 320, height: 180 })
    if (!res || res.code !== 'OK' || !res.data) throw new Error(res?.message || '获取录制源失败')
    if (kind === 'screen') screenSources.value = res.data
    else windowSources.value = res.data
    sourcesLoaded[kind] = true
    if (kind === 'screen' && !selectedSourceId.value) {
      // 单显示器用户免点一次：默认选中第一块屏
      selectedSourceId.value = res.data[0]?.id ?? ''
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '获取录制源失败'
  } finally {
    loadingSources.value = false
  }
}

/** 弹出区域选择覆盖窗（桌面快照背景 + 拖拽框选），确定后回传 { sourceId, rect } */
async function pickRegion(): Promise<void> {
  error.value = ''
  pickingRegion.value = true
  try {
    const res = await window.qizuo?.record.pickRegion()
    if (!res || res.code !== 'OK') throw new Error(res?.message || '选择录制区域失败')
    region.value = res.data ?? null
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择录制区域失败'
  } finally {
    pickingRegion.value = false
  }
}

/* ─────────────────────────── 音频开关 ─────────────────────────── */
/** 系统声音（桌面声环，Windows）与麦克风，可单开 / 双开（混音）/ 全关 */
const sysAudio = ref(false)
const micAudio = ref(false)

/* ─────────────────────────── 帧率与分辨率 ─────────────────────────── */
/** 帧率选项；分辨率按目标高度算（保持宽高比，只缩不放），raw = 原始分辨率 */
type ResKey = 'raw' | '720' | '1080' | '1440'
const FPS_OPTIONS = [24, 30, 60]
const RES_OPTIONS: Array<{ key: ResKey; label: string; height: number }> = [
  { key: 'raw', label: '原始', height: 0 },
  { key: '720', label: '720p', height: 720 },
  { key: '1080', label: '1080p', height: 1080 },
  { key: '1440', label: '1440p', height: 1440 }
]
const fps = ref(30)
const resolution = ref<ResKey>('raw')

function setRes(value: string): void {
  if (RES_OPTIONS.some((r) => r.key === value)) resolution.value = value as ResKey
}
const targetHeight = computed(
  () => RES_OPTIONS.find((r) => r.key === resolution.value)?.height ?? 0
)
/** 码率随分辨率走，避免高分辨率配低码率糊掉 */
const videoBitrate = computed(() => {
  if (targetHeight.value >= 1440) return 12_000_000
  if (targetHeight.value >= 1080) return 8_000_000
  if (targetHeight.value >= 720) return 5_000_000
  return 0
})

/* ─────────────────────────── 录制流程 ─────────────────────────── */
const recording = ref(false)
const elapsedMs = ref(0)
const error = ref('')
/** 录制完成提示：本次输出文件 */
const lastOutput = ref('')
const stopping = ref(false)

// 非响应式录制内部状态（响应式包装会拖慢分块写入）
let recorder: MediaRecorder | null = null
let rawStream: MediaStream | null = null
let micStream: MediaStream | null = null
let audioCtx: AudioContext | null = null
let drawTimer: number | null = null
let elapsedTimer: number | null = null
let writeToken = ''
let outPath = ''
/** 分块写入串行链：MediaRecorder 分块到达即排队，保证按序落盘 */
let writeChain: Promise<void> = Promise.resolve()
let chunkError: Error | null = null

/** 输出编码：带音频时优先含 opus 的组合，回退 vp8+opus，最后裸 webm */
function pickMimeType(withAudio: boolean): string {
  const candidates = withAudio
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type
  }
  return ''
}

/** 采集音频轨：系统声音用「视频+声环合并请求」拿到的流，麦克风走普通设备采集；
 *  双开时经 WebAudio 混成一条轨。麦克风某一路失败时提示并继续（保证视频能录上）。
 *
 *  关键坑（踩坑记录）：桌面声环不能对同一个 chromeMediaSourceId 单独发第二次
 *  getUserMedia——那次请求会抢占捕获会话，第一次的视频轨从此不出帧（录出来全白）。
 *  所以系统声音必须与视频在同一次请求里获取（sysReady 即合并请求的返回流）。 */
async function collectAudioTracks(sysReady: MediaStream | null): Promise<MediaStreamTrack[]> {
  const streams: MediaStream[] = []
  if (sysReady) streams.push(sysReady)
  if (micAudio.value) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streams.push(micStream)
    } catch {
      toast.info('麦克风采集失败，请检查系统麦克风权限')
    }
  }
  if (streams.length === 0) return []
  if (streams.length === 1) return [...streams[0]!.getAudioTracks()]
  // 双开混音：两路都接进 WebAudio 目标节点，输出一条混合音轨
  audioCtx = new AudioContext()
  const dest = audioCtx.createMediaStreamDestination()
  for (const s of streams) {
    audioCtx.createMediaStreamSource(s).connect(dest)
  }
  return dest.stream.getAudioTracks()
}

async function startRecording(): Promise<void> {
  error.value = ''
  lastOutput.value = ''
  const sourceId = mode.value === 'region' ? (region.value?.sourceId ?? '') : selectedSourceId.value
  if (!sourceId) {
    error.value = mode.value === 'region' ? '请先框选录制区域' : '请先选择要录制的目标'
    return
  }
  try {
    // 1) 经主进程提供的 sourceId 取桌面捕获流。
    //    全屏/窗口模式把帧率与分辨率上限下到采集约束（Chromium 原生缩放，保持宽高比）；
    //    区域模式按原始分辨率采集（裁剪前降采样会损画质），缩放在裁剪画布上做。
    //    （mandatory 约束是 Electron 专用，标准 DOM 类型未收录；用 Parameters 取参数类型避开 no-undef）
    const mandatory: Record<string, unknown> = {
      chromeMediaSource: 'desktop',
      chromeMediaSourceId: sourceId,
      maxFrameRate: fps.value
    }
    if (mode.value !== 'region' && targetHeight.value > 0) {
      mandatory.maxHeight = targetHeight.value
    }
    // 系统声音开启时必须与视频合并成一次请求（见 collectAudioTracks 注释），失败降级纯视频
    let sysDegraded = false
    let sysReady: MediaStream | null = null
    if (sysAudio.value) {
      try {
        rawStream = await navigator.mediaDevices.getUserMedia({
          audio: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId } },
          video: { mandatory }
        } as unknown as Parameters<typeof navigator.mediaDevices.getUserMedia>[0])
        sysReady = rawStream
      } catch {
        sysDegraded = true
        toast.info('系统声音采集失败，本次录制将不含系统声音')
      }
    }
    if (!rawStream) {
      rawStream = await navigator.mediaDevices.getUserMedia(
        { audio: false, video: { mandatory } } as unknown as Parameters<typeof navigator.mediaDevices.getUserMedia>[0]
      )
    }

    // 2) 音频轨（可关）＋ 先建落盘会话再启动编码器，避免最早一批分块丢失
    const audioTracks = await collectAudioTracks(sysAudio.value && !sysDegraded ? sysReady : null)
    const startRes = await window.qizuo?.record.start()
    if (!startRes || startRes.code !== 'OK' || !startRes.data) {
      throw new Error(startRes?.message || '创建录制会话失败')
    }
    writeToken = startRes.data.token
    outPath = startRes.data.filePath
    chunkError = null

    // 3) 编码器输入：全屏/窗口直接录原始流；区域模式用隐藏 canvas 按选定帧率裁剪后喂给编码器
    let input: MediaStream = rawStream
    if (mode.value === 'region' && region.value) {
      const cropped = await buildRegionStream(region.value, fps.value, targetHeight.value)
      input = new MediaStream([...cropped.getVideoTracks(), ...audioTracks])
    } else if (audioTracks.length > 0) {
      input = new MediaStream([...rawStream.getVideoTracks(), ...audioTracks])
    }

    const mimeType = pickMimeType(audioTracks.length > 0)
    recorder = new MediaRecorder(
      input,
      mimeType ? { mimeType, videoBitsPerSecond: videoBitrate.value || undefined } : undefined
    )
    recorder.ondataavailable = (event: BlobEvent) => {
      if (!event.data || event.data.size === 0) return
      writeChain = writeChain
        .then(async () => {
          if (!writeToken) return
          const buffer = await event.data.arrayBuffer()
          await window.qizuo?.record.writeChunk(writeToken, arrayBufferToBase64(new Uint8Array(buffer)))
        })
        .catch((err: unknown) => {
          chunkError = err instanceof Error ? err : new Error(String(err))
        })
    }
    recorder.start(1000)

    // 区域模式：录制期间显示选区边框（四条红色贴边条），随时知道录制边界在哪。
    // 注意必须传纯对象：region.value 是 Vue 响应式 Proxy，过 contextBridge 会被
    // 结构化克隆拒绝（"An object could not be cloned."），逐字段展开成普通对象。
    if (mode.value === 'region' && region.value) {
      const sel = region.value
      void window.qizuo?.record.showFrame({
        rect: { ...sel.rect },
        displayX: sel.displayX,
        displayY: sel.displayY
      })
    }

    // 4) 进入录制态：计时 + 停止/取消按钮
    recording.value = true
    elapsedMs.value = 0
    const startAt = Date.now()
    elapsedTimer = window.setInterval(() => {
      elapsedMs.value = Date.now() - startAt
    }, 250)
  } catch (err) {
    await cleanup(false)
    error.value = err instanceof Error ? err.message : '开始录制失败'
  }
}

/**
 * 区域模式：等视频元数据出来后，按「视频实际分辨率 / 覆盖层内容尺寸」换算物理像素裁剪矩形。
 * fps = 裁剪画布的采集帧率；targetHeight > 0 时把裁剪结果按高度等比缩小（只缩不放）。
 */
async function buildRegionStream(
  selection: RecordRegionSelection,
  fps: number,
  targetHeight: number
): Promise<MediaStream> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = rawStream
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('视频流元数据加载超时')), 8000)
    video.onloadedmetadata = () => {
      window.clearTimeout(timer)
      resolve()
    }
    void video.play().catch(() => undefined)
  })
  const crop = regionRectToCrop(
    selection.rect,
    selection.clientWidth,
    selection.clientHeight,
    video.videoWidth,
    video.videoHeight
  )
  // 分辨率档位：按高度等比缩放，区域比目标还小则保持原样（不放大）
  let outW = crop.sw
  let outH = crop.sh
  if (targetHeight > 0 && outH > targetHeight) {
    const k = targetHeight / outH
    outW = Math.round(outW * k)
    outH = targetHeight
  }
  const target = document.createElement('canvas')
  target.width = outW
  target.height = outH
  const g = target.getContext('2d')
  if (!g) throw new Error('无法创建裁剪画布')
  const draw = (): void => {
    g.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH)
  }
  draw()
  drawTimer = window.setInterval(draw, Math.max(8, Math.round(1000 / fps)))
  return target.captureStream(fps)
}

async function stopRecording(): Promise<void> {
  if (!recorder) return
  stopping.value = true
  try {
    // stop 触发最后一批 dataavailable（含尾部元数据），onstop 后再等串行链写完
    await new Promise<void>((resolve) => {
      const r = recorder as MediaRecorder
      r.onstop = () => resolve()
      if (r.state !== 'inactive') r.stop()
      else resolve()
    })
    await writeChain
    const stopRes = await window.qizuo?.record.stop(writeToken)
    if (!stopRes || stopRes.code !== 'OK' || !stopRes.data) {
      throw new Error(stopRes?.message || '保存录制文件失败')
    }
    if (chunkError) throw chunkError
    lastOutput.value = outPath
    toast.success(`录制完成（${formatRecordSize(stopRes.data.size)}），已保存到 Recordings`)
    await loadList()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存录制文件失败'
    // 收尾失败时删除半成品，避免留下打不开的文件
    await abortSession()
  } finally {
    stopping.value = false
    await cleanup(false)
  }
}

async function cancelRecording(): Promise<void> {
  try {
    if (recorder && recorder.state !== 'inactive') recorder.stop()
  } catch {
    // 编码器已失效时直接走会话取消
  }
  recording.value = false
  await cleanup(true)
}

async function abortSession(): Promise<void> {
  if (!writeToken) return
  try {
    await window.qizuo?.record.abort(writeToken)
  } catch {
    // 会话可能已被主进程收尾
  }
}

/** 释放流 / 计时器 / 画布 / 混音器；abort 为 true 时同时删除半成品文件 */
async function cleanup(abort: boolean): Promise<void> {
  recorder = null
  if (drawTimer !== null) {
    window.clearInterval(drawTimer)
    drawTimer = null
  }
  if (elapsedTimer !== null) {
    window.clearInterval(elapsedTimer)
    elapsedTimer = null
  }
  rawStream?.getTracks().forEach((t) => t.stop())
  rawStream = null
  micStream?.getTracks().forEach((t) => t.stop())
  micStream = null
  if (audioCtx) {
    void audioCtx.close().catch(() => undefined)
    audioCtx = null
  }
  await writeChain.catch(() => undefined)
  writeChain = Promise.resolve()
  if (abort) await abortSession()
  writeToken = ''
  outPath = ''
  recording.value = false
  // 边框在所有收尾路径（停止/取消/出错）统一隐藏
  void window.qizuo?.record.hideFrame()
}

onBeforeUnmount(() => {
  if (recording.value || writeToken) void cancelRecording()
})

/* ─────────────────────────── 录制文件列表 ─────────────────────────── */
const recordings = ref<RecordFileItem[]>([])
const loadingList = ref(false)

async function loadList(): Promise<void> {
  loadingList.value = true
  try {
    const res = await window.qizuo?.record.list()
    if (res?.code === 'OK' && res.data) recordings.value = res.data
  } catch {
    // 列表读取失败不打断主流程
  } finally {
    loadingList.value = false
  }
}

/** 另存为：选目标位置后复制过去（保留原文件） */
async function saveAs(item: RecordFileItem): Promise<void> {
  try {
    const to = await ctx.file.chooseSavePath({
      suggestedName: item.name,
      filters: [{ name: 'WebM 视频', extensions: ['webm'] }]
    })
    if (!to) return
    const res = await window.qizuo?.record.saveAs(item.path, to)
    if (!res || res.code !== 'OK') throw new Error(res?.message || '另存失败')
    toast.success('已另存')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '另存失败')
  }
}

async function revealItem(item: RecordFileItem): Promise<void> {
  try {
    await ctx.file.revealInFolder(item.path)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '打开文件夹失败')
  }
}

function formatTime(mtimeMs: number): string {
  const d = new Date(mtimeMs)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
</script>

<template>
  <div class="recorder">
    <n-alert type="info" :bordered="false">
      输出为 WebM（优先 VP9 编码，自动回退 VP8），帧率与分辨率可在下方调整；边录边写入安装目录的 Recordings 文件夹，录制完成后可在列表里另存到任意位置。
    </n-alert>

    <n-radio-group :value="mode" size="small" @update:value="setMode">
      <n-radio-button v-for="m in MODES" :key="m.key" :value="m.key">{{ m.label }}</n-radio-button>
    </n-radio-group>

    <!-- 全屏 / 窗口：缩略图网格选目标 -->
    <template v-if="mode !== 'region'">
      <div v-if="loadingSources" class="recorder__loading">
        <n-spin size="small" />
        <span>正在获取可录制的{{ mode === 'screen' ? '显示器' : '窗口' }}…</span>
      </div>
      <div v-else-if="sources.length === 0" class="recorder__empty">
        未找到可录制的{{ mode === 'screen' ? '显示器' : '窗口' }}（本应用自己的窗口不会出现在列表里）
      </div>
      <div v-else class="recorder__grid">
        <button
          v-for="s in sources"
          :key="s.id"
          type="button"
          class="recorder__card"
          :class="{ 'recorder__card--on': selectedSourceId === s.id }"
          @click="selectedSourceId = s.id"
        >
          <img v-if="s.thumbnail" :src="s.thumbnail" class="recorder__thumb" alt="" draggable="false" />
          <span class="recorder__name" :title="s.name">{{ s.name || (mode === 'screen' ? '显示器' : '窗口') }}</span>
        </button>
      </div>
    </template>

    <!-- 区域：弹出覆盖窗框选 -->
    <template v-else>
      <div class="recorder__row">
        <n-button size="small" secondary :loading="pickingRegion" @click="pickRegion">
          {{ region ? '重新框选区域' : '框选录制区域' }}
        </n-button>
        <n-tag v-if="region" size="small" :bordered="false" type="info">
          已选区域 {{ Math.round(region.rect.width) }} × {{ Math.round(region.rect.height) }}
        </n-tag>
      </div>
    </template>

    <!-- 音频开关 -->
    <div class="recorder__row recorder__audio">
      <span class="recorder__audio-item">
        <n-switch v-model:value="sysAudio" size="small" />
        系统声音
      </span>
      <span class="recorder__audio-item">
        <n-switch v-model:value="micAudio" size="small" />
        麦克风
      </span>
      <span class="recorder__hint">两者都开时自动混成一条音轨</span>
    </div>

    <!-- 帧率与分辨率 -->
    <div class="recorder__row recorder__audio">
      <span class="recorder__audio-item">帧率</span>
      <n-radio-group :value="fps" size="small" @update:value="(v: number) => (fps = v)">
        <n-radio-button v-for="f in FPS_OPTIONS" :key="f" :value="f">{{ f }}</n-radio-button>
      </n-radio-group>
      <span class="recorder__audio-item">分辨率</span>
      <n-radio-group :value="resolution" size="small" @update:value="(v: string) => setRes(v)">
        <n-radio-button v-for="r in RES_OPTIONS" :key="r.key" :value="r.key">{{ r.label }}</n-radio-button>
      </n-radio-group>
    </div>

    <!-- 录制中：计时 + 停止/取消 -->
    <div v-if="recording" class="recorder__live">
      <span class="recorder__dot" />
      <span class="recorder__timer">录制中 {{ formatRecordDuration(elapsedMs) }}</span>
      <n-button size="small" type="error" :loading="stopping" @click="stopRecording">停止并保存</n-button>
      <n-button size="small" quaternary @click="cancelRecording">取消录制</n-button>
    </div>
    <n-button v-else type="primary" :disabled="!canStart" @click="startRecording">开始录制</n-button>

    <n-alert
      v-if="lastOutput"
      type="success"
      :bordered="false"
      title="录制完成"
      class="recorder__result"
    >
      <span class="recorder__result-path" :title="lastOutput">{{ lastOutput }}</span>
    </n-alert>

    <!-- 录制文件列表（安装目录/Recordings） -->
    <div class="recorder__files">
      <div class="recorder__files-head">
        <span>Recordings</span>
        <n-button size="tiny" quaternary :loading="loadingList" @click="loadList">刷新</n-button>
      </div>
      <p v-if="recordings.length === 0 && !loadingList" class="recorder__files-empty">
        还没有录制文件，录一段试试
      </p>
      <div v-for="item in recordings" :key="item.path" class="recorder__file">
        <div class="recorder__file-info">
          <span class="recorder__file-name" :title="item.path">{{ item.name }}</span>
          <span class="recorder__file-meta">{{ formatTime(item.mtimeMs) }} · {{ formatRecordSize(item.size) }}</span>
        </div>
        <div class="recorder__file-actions">
          <n-button size="tiny" quaternary @click="saveAs(item)">另存为</n-button>
          <n-button size="tiny" quaternary @click="revealItem(item)">打开位置</n-button>
        </div>
      </div>
    </div>

    <n-alert v-if="error" type="error" :bordered="false" :title="error" class="recorder__error" />
  </div>
</template>

<style scoped>
.recorder {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.recorder__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.recorder__audio-item {
  display: inline-flex;
  align-items: center;
  gap: var(--qz-s1);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.recorder__hint {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
}

.recorder__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: var(--qz-s2);
}

.recorder__card {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
  padding: var(--qz-s2);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  cursor: pointer;
  text-align: left;
}

.recorder__card--on {
  border-color: var(--qz-primary, #0a84ff);
  box-shadow: 0 0 0 1px var(--qz-primary, #0a84ff);
}

.recorder__thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border-radius: var(--qz-r-sm, 6px);
  background: var(--qz-surface-2);
}

.recorder__name {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recorder__loading,
.recorder__empty {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
}

.recorder__live {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.recorder__dot {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  background: #e5484d;
  animation: recorder-pulse 1.2s ease-in-out infinite;
}

@keyframes recorder-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.25;
  }
}

.recorder__timer {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.recorder__result-path {
  word-break: break-all;
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-xs);
}

.recorder__files {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
}

.recorder__files-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--qz-fs-sm);
  font-weight: 600;
  color: var(--qz-text-2);
}

.recorder__files-empty {
  margin: 0;
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
}

.recorder__file {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  padding: var(--qz-s2) var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.recorder__file-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.recorder__file-name {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recorder__file-meta {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
}

.recorder__file-actions {
  display: flex;
  align-items: center;
  gap: var(--qz-s1);
  flex-shrink: 0;
}

.recorder__error :deep(.n-alert__title) {
  word-break: break-all;
}
</style>
