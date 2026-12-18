<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import QRCode from 'qrcode'
import {
  CopyOutline,
  FolderOpenOutline,
  SearchOutline,
  NAlert,
  NButton,
  NEmpty,
  NIcon,
  NInput,
  NInputNumber,
  NSwitch,
  NTabPane,
  NTabs,
  NTag
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import type { LanPeer, LanReceivedEntry, LanSendFileResult, LanShareState, LanSharedEntry } from '@qizuo/plugin-sdk'

const ctx = useToolContext()
const toast = useToastStore()

const tab = ref('share')
const error = ref('')

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatTime(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/* ------------------------------ 共享给局域网 ------------------------------ */
const share = ref<LanShareState | null>(null)
const starting = ref(false)
const stopping = ref(false)
const allowUpload = ref(false)
const saveDir = ref('')
const qrDataUrl = ref('')
const localInfo = ref<{ hostname: string; ips: string[] } | null>(null)
let pollTimer: number | null = null

const sharedPaths = ref<LanSharedEntry[]>([])

async function chooseShareItems(): Promise<void> {
  error.value = ''
  try {
    const picked = await ctx.file.selectPaths({
      includeDirectories: true,
      multiple: true,
      filters: [{ name: '全部文件', extensions: ['*'] }]
    })
    if (picked.length === 0) return
    sharedPaths.value = picked.map((p) => ({
      path: p.path,
      name: p.name,
      size: p.size,
      isDirectory: p.isDirectory
    }))
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择文件失败'
  }
}

async function chooseSaveDir(): Promise<void> {
  try {
    const dir = await ctx.file.openDirectory()
    if (dir) {
      saveDir.value = dir.path
      await ctx.storage.set('receiveDir', dir.path)
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择保存目录失败'
  }
}

async function startShare(): Promise<void> {
  if (sharedPaths.value.length === 0) {
    error.value = '请先选择要共享的文件或文件夹'
    return
  }
  starting.value = true
  error.value = ''
  try {
    const state = await ctx.lan.startShare({
      paths: sharedPaths.value.map((p) => p.path),
      allowUpload: allowUpload.value,
      ...(saveDir.value ? { saveDir: saveDir.value } : {})
    })
    share.value = state
    toast.success(`共享已开启（端口 ${state.port}）`)
    await renderQr()
    startPolling()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '开启共享失败'
  } finally {
    starting.value = false
  }
}

async function stopShare(): Promise<void> {
  stopping.value = true
  try {
    await ctx.lan.stopShare()
    share.value = null
    qrDataUrl.value = ''
    stopPolling()
    toast.info('共享已停止')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '停止共享失败'
  } finally {
    stopping.value = false
  }
}

/** 首选一个局域网地址（非回环优先）生成二维码 */
async function renderQr(): Promise<void> {
  const urls = share.value?.urls ?? []
  const best = urls.find((u) => !u.ip.startsWith('127.')) ?? urls[0]
  if (!best) {
    qrDataUrl.value = ''
    return
  }
  try {
    qrDataUrl.value = await QRCode.toDataURL(best.url, { margin: 1, width: 168 })
  } catch {
    qrDataUrl.value = ''
  }
}

async function copyLink(url: string): Promise<void> {
  try {
    await ctx.clipboard.writeText(url)
    toast.success('已复制链接')
  } catch {
    toast.error('复制失败')
  }
}

async function copyToken(): Promise<void> {
  const token = share.value?.token
  if (!token) return
  try {
    await ctx.clipboard.writeText(token)
    toast.success(`已复制连接码 ${token}`)
  } catch {
    toast.error('复制失败')
  }
}

function startPolling(): void {
  stopPolling()
  pollTimer = window.setInterval(() => {
    void ctx.lan
      .shareState()
      .then((state) => {
        if (state.running) share.value = state
        else {
          share.value = null
          qrDataUrl.value = ''
          stopPolling()
        }
      })
      .catch(() => undefined)
  }, 2000)
}

function stopPolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer)
    pollTimer = null
  }
}

async function revealReceived(item: LanReceivedEntry): Promise<void> {
  try {
    await ctx.file.revealInFolder(item.path)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '无法定位文件')
  }
}

onMounted(async () => {
  // 只读本机信息与共享状态：无需授权弹窗，用于恢复页面状态
  try {
    localInfo.value = await ctx.lan.getLocalInfo()
  } catch {
    // 忽略
  }
  try {
    const state = await ctx.lan.shareState()
    if (state.running) {
      share.value = state
      allowUpload.value = state.allowUpload
      saveDir.value = state.saveDir
      sharedPaths.value = state.shared
      await renderQr()
      startPolling()
    }
  } catch {
    // 忽略
  }
  try {
    const savedDir = await ctx.storage.get<string>('receiveDir')
    if (savedDir && !saveDir.value) saveDir.value = savedDir
  } catch {
    // 忽略
  }
})

onUnmounted(() => {
  stopPolling()
})

/* ------------------------------ 发给指定设备 ------------------------------ */
const sendPaths = ref<Array<{ path: string; name: string; size: number }>>([])
const peers = ref<LanPeer[]>([])
const discovering = ref(false)
const manualHost = ref('')
const manualPort = ref<number | null>(null)
const manualToken = ref('')
const selectedPeerIp = ref('')
const sending = ref(false)
const sendResults = ref<LanSendFileResult[]>([])

const target = computed(() => {
  if (selectedPeerIp.value) {
    const peer = peers.value.find((p) => p.ip === selectedPeerIp.value)
    if (peer && manualToken.value.trim()) {
      return { host: peer.ip, port: peer.port, token: manualToken.value.trim() }
    }
    return null
  }
  const host = manualHost.value.trim()
  const port = manualPort.value ?? 0
  const token = manualToken.value.trim()
  return host && port > 0 && token ? { host, port, token } : null
})

const targetLabel = computed(() => {
  if (selectedPeerIp.value) {
    const peer = peers.value.find((p) => p.ip === selectedPeerIp.value)
    return peer ? `${peer.name}（${peer.ip}:${peer.port}）` : selectedPeerIp.value
  }
  if (target.value) return `${target.value.host}:${target.value.port}`
  return '未指定'
})

async function chooseSendItems(): Promise<void> {
  error.value = ''
  try {
    const picked = await ctx.file.selectPaths({
      includeDirectories: false,
      multiple: true,
      filters: [{ name: '全部文件', extensions: ['*'] }]
    })
    if (picked.length === 0) return
    sendPaths.value = picked.filter((p) => !p.isDirectory).map((p) => ({ path: p.path, name: p.name, size: p.size }))
  } catch (err) {
    error.value = err instanceof Error ? err.message : '选择文件失败'
  }
}

async function discover(): Promise<void> {
  discovering.value = true
  try {
    peers.value = await ctx.lan.discoverPeers(1500)
    if (peers.value.length === 0) toast.info('没有发现正在共享的其他工具箱设备')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '扫描失败'
  } finally {
    discovering.value = false
  }
}

function selectPeer(ip: string): void {
  selectedPeerIp.value = selectedPeerIp.value === ip ? '' : ip
}

async function send(): Promise<void> {
  if (sendPaths.value.length === 0) {
    error.value = '请先选择要发送的文件'
    return
  }
  if (!target.value) {
    error.value = '请先选择目标设备（或手动填写地址、端口与连接码）'
    return
  }
  sending.value = true
  error.value = ''
  sendResults.value = []
  try {
    const result = await ctx.lan.sendToPeer({
      host: target.value.host,
      port: target.value.port,
      token: target.value.token,
      paths: sendPaths.value.map((p) => p.path)
    })
    sendResults.value = result.results
    if (result.ok) toast.success(`已发送 ${result.results.length} 个文件`)
    else toast.error('部分文件发送失败')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '发送失败'
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div class="lan-tool">
    <div class="lan-tool__status">
      <n-tag size="small" :bordered="false" :type="share?.running ? 'success' : 'default'">
        {{ share?.running ? `共享中（端口 ${share.port} · 连接码 ${share.token}）` : '未共享' }}
      </n-tag>
      <span v-if="localInfo" class="lan-tool__self">
        本机：{{ localInfo.hostname }}<template v-if="localInfo.ips.length">（{{ localInfo.ips.join(' / ') }}）</template>
      </span>
    </div>

    <n-alert v-if="error" type="warning" :bordered="false" :title="error" />

    <n-tabs v-model:value="tab" type="line" animated>
      <!-- 共享给局域网 -->
      <n-tab-pane name="share" tab="共享给局域网">
        <template v-if="!share?.running">
          <div class="lan-tool__row">
            <n-button size="small" secondary @click="chooseShareItems">
              <template #icon>
                <n-icon :size="15" :component="FolderOpenOutline" />
              </template>
              选择文件 / 文件夹
            </n-button>
            <span class="lan-tool__hint">
              {{ sharedPaths.length > 0 ? `已选 ${sharedPaths.length} 项` : '未选择' }}
            </span>
          </div>

          <div v-if="sharedPaths.length > 0" class="lan-tool__picked">
            <div v-for="item in sharedPaths" :key="item.path" class="lan-tool__picked-row">
              <span :title="item.path">{{ item.name }}</span>
              <span class="lan-tool__picked-meta">
                <n-tag v-if="item.isDirectory" size="tiny" :bordered="false">文件夹</n-tag>
                {{ item.isDirectory ? '' : humanSize(item.size) }}
              </span>
            </div>
          </div>

          <label class="lan-tool__field lan-tool__field--inline">
            <span>允许对方上传文件到本机</span>
            <n-switch v-model:value="allowUpload" size="small" />
          </label>

          <div v-if="allowUpload" class="lan-tool__row">
            <n-button size="small" secondary @click="chooseSaveDir">选择保存目录</n-button>
            <span class="lan-tool__hint" :title="saveDir">{{ saveDir || '未选择（默认保存到数据目录）' }}</span>
          </div>

          <n-button type="primary" size="small" :loading="starting" @click="startShare">开启共享</n-button>
        </template>

        <template v-else>
          <n-alert type="success" :bordered="false" title="共享已开启">
            <div class="lan-tool__urls">
              <div v-for="u in share.urls" :key="u.url" class="lan-tool__url-row">
                <a :href="u.url" target="_blank" rel="noreferrer" class="lan-tool__url">{{ u.url }}</a>
                <span class="lan-tool__iface">{{ u.iface }}</span>
                <n-button size="tiny" quaternary @click="copyLink(u.url)">
                  <template #icon>
                    <n-icon :size="13" :component="CopyOutline" />
                  </template>
                  复制
                </n-button>
              </div>
            </div>
            <p class="lan-tool__tip">
              局域网内设备用浏览器打开上方地址即可下载{{ share.allowUpload ? ' / 上传' : '' }}；链接含连接码，请勿外传。
              对方用工具箱直传时，填写地址、端口与本连接码。
            </p>
          </n-alert>

          <div class="lan-tool__share-panel">
            <img v-if="qrDataUrl" :src="qrDataUrl" alt="共享地址二维码" class="lan-tool__qr" />
            <div class="lan-tool__share-meta">
              <div>端口 {{ share.port }} · 连接码 <b class="lan-tool__token">{{ share.token }}</b></div>
              <div class="lan-tool__hint">手机扫码可直接打开；「{{ share.allowUpload ? '已开启' : '未开启' }}接收上传」</div>
              <n-button size="tiny" quaternary @click="copyToken">复制连接码</n-button>
            </div>
          </div>

          <div v-if="share.allowUpload && share.received.length > 0" class="lan-tool__received">
            <div class="lan-tool__list-head">本次收到的文件（保存于 {{ share.saveDir }}）</div>
            <div v-for="item in share.received" :key="item.path" class="lan-tool__picked-row">
              <span :title="item.path">{{ item.name }}</span>
              <span class="lan-tool__picked-meta">
                {{ humanSize(item.size) }} · 来自 {{ item.from || '?' }} · {{ formatTime(item.receivedAt) }}
                <n-button size="tiny" quaternary @click="revealReceived(item)">定位</n-button>
              </span>
            </div>
          </div>

          <n-button size="small" secondary type="warning" :loading="stopping" @click="stopShare">停止共享</n-button>
        </template>
      </n-tab-pane>

      <!-- 发给指定设备 -->
      <n-tab-pane name="send" tab="发给指定设备">
        <div class="lan-tool__row">
          <n-button size="small" secondary @click="chooseSendItems">
            <template #icon>
              <n-icon :size="15" :component="FolderOpenOutline" />
            </template>
            选择要发送的文件
          </n-button>
          <span class="lan-tool__hint">
            {{ sendPaths.length > 0 ? `已选 ${sendPaths.length} 个（合计 ${humanSize(sendPaths.reduce((s, p) => s + p.size, 0))}）` : '未选择' }}
          </span>
        </div>

        <div class="lan-tool__row">
          <n-button size="small" secondary :loading="discovering" @click="discover">
            <template #icon>
              <n-icon :size="15" :component="SearchOutline" />
            </template>
            扫描局域网设备
          </n-button>
          <span class="lan-tool__hint">对方需已装 Qizuo 工具箱并在「共享给局域网」页开启共享</span>
        </div>

        <div v-if="peers.length > 0" class="lan-tool__peers">
          <div
            v-for="p in peers"
            :key="p.ip"
            class="lan-tool__peer"
            :class="{ 'lan-tool__peer--active': selectedPeerIp === p.ip }"
            @click="selectPeer(p.ip)"
          >
            <b>{{ p.name }}</b>
            <span class="lan-tool__hint">{{ p.ip }}:{{ p.port }} · v{{ p.version || '?' }}</span>
          </div>
        </div>

        <div class="lan-tool__manual">
          <span class="lan-tool__label">或手动填写：</span>
          <n-input v-model:value="manualHost" size="small" placeholder="对方 IP" class="lan-tool__ip" />
          <n-input-number v-model:value="manualPort" size="small" :min="1" :max="65535" placeholder="端口" class="lan-tool__port" />
          <n-input v-model:value="manualToken" size="small" placeholder="对方连接码" class="lan-tool__token-input" />
        </div>
        <div class="lan-tool__hint lan-tool__target">目标：{{ targetLabel || '未指定' }}</div>

        <n-button type="primary" size="small" :loading="sending" @click="send">发送</n-button>

        <div v-if="sendResults.length > 0" class="lan-tool__results">
          <div v-for="r in sendResults" :key="r.path" class="lan-tool__picked-row">
            <span :title="r.path">{{ r.name }}</span>
            <span class="lan-tool__picked-meta">
              <n-tag size="tiny" :bordered="false" :type="r.ok ? 'success' : 'error'">
                {{ r.ok ? '成功' : r.error || '失败' }}
              </n-tag>
            </span>
          </div>
        </div>
      </n-tab-pane>
    </n-tabs>

    <n-empty
      v-if="!share?.running && tab === 'share' && sharedPaths.length === 0"
      description="选择文件后开启共享，局域网内任何设备都能用浏览器下载"
      class="lan-tool__empty"
    />
  </div>
</template>

<style scoped>
.lan-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.lan-tool__status {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.lan-tool__self {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  font-family: var(--qz-mono);
  word-break: break-all;
}

.lan-tool__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
  margin-bottom: var(--qz-s2);
}

.lan-tool__hint {
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-3);
  word-break: break-all;
  min-width: 0;
}

.lan-tool__field {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s1);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
  margin-bottom: var(--qz-s2);
}

.lan-tool__field--inline {
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
  gap: var(--qz-s2);
}

.lan-tool__picked {
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  margin-bottom: var(--qz-s2);
  max-height: 160px;
  overflow: auto;
}

.lan-tool__picked-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
  padding: 4px var(--qz-s2);
  font-size: var(--qz-fs-sm);
}

.lan-tool__picked-row:hover {
  background: var(--qz-surface-2);
}

.lan-tool__picked-row > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
}

.lan-tool__picked-meta {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--qz-s1);
  color: var(--qz-text-3);
  font-size: var(--qz-fs-xs);
}

.lan-tool__urls {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lan-tool__url-row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.lan-tool__url {
  font-family: var(--qz-mono);
  font-size: var(--qz-fs-sm);
  word-break: break-all;
  color: var(--qz-link, #1667d9);
}

.lan-tool__iface {
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-3);
  flex: none;
}

.lan-tool__tip {
  margin: var(--qz-s2) 0 0;
  font-size: var(--qz-fs-xs);
  color: var(--qz-text-2);
}

.lan-tool__share-panel {
  display: flex;
  align-items: center;
  gap: var(--qz-s3);
}

.lan-tool__qr {
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: #fff;
  flex: none;
}

.lan-tool__share-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.lan-tool__token {
  font-family: var(--qz-mono);
  letter-spacing: 2px;
  color: var(--qz-text);
}

.lan-tool__received {
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  overflow: hidden;
}

.lan-tool__list-head {
  padding: var(--qz-s2);
  border-bottom: 1px solid var(--qz-border);
  font-size: var(--qz-fs-sm);
  color: var(--qz-text-2);
}

.lan-tool__peers {
  display: flex;
  gap: var(--qz-s2);
  flex-wrap: wrap;
  margin-bottom: var(--qz-s2);
}

.lan-tool__peer {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--qz-s2) var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  cursor: pointer;
  font-size: var(--qz-fs-sm);
}

.lan-tool__peer:hover {
  background: var(--qz-surface-2);
}

.lan-tool__peer--active {
  border-color: var(--qz-primary, #1667d9);
  background: var(--qz-surface-2);
}

.lan-tool__manual {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
  margin-bottom: var(--qz-s1);
}

.lan-tool__ip {
  width: 160px;
}

.lan-tool__port {
  width: 110px;
}

.lan-tool__token-input {
  width: 130px;
}

.lan-tool__target {
  margin-bottom: var(--qz-s2);
}

.lan-tool__results {
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
  margin-top: var(--qz-s2);
}

.lan-tool__empty {
  margin-top: var(--qz-s3);
}
</style>
