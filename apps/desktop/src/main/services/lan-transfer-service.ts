import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import dgram from 'node:dgram'
import { hostname, networkInterfaces } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import {
  AppError,
  type LanLocalInfo,
  type LanPeer,
  type LanReceivedEntry,
  type LanSendFileResult,
  type LanSendOptions,
  type LanSendResult,
  type LanShareOptions,
  type LanShareState,
  type LanShareUrl,
  type LanSharedEntry
} from '@qizuo/plugin-sdk'

/** UDP 发现广播端口（工具箱实例之间约定俗成） */
const DISCOVERY_PORT = 41_888
/** UDP 发现请求报文 */
const DISCOVERY_REQUEST = 'QIZUO_DISCOVER_V1'
/** 展开共享文件夹时的文件数上限（防炸内存 / 防遍历爆炸） */
const MAX_FLATTEN_FILES = 2000
/** 直传单个文件的连接超时（毫秒） */
const SEND_TIMEOUT_MS = 60_000

interface FlattenedFile {
  abs: string
  /** 浏览器里显示的相对名（共享名/子路径） */
  rel: string
  name: string
  size: number
}

export interface LanTransferServiceDeps {
  /** 允许上传时的默认保存目录 */
  defaultSaveDir: string
  /** 工具箱版本（发现协议里回给对方） */
  version: string
  log?(event: string, detail?: unknown): void
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 上传文件名只保留文件名部分，去掉非法字符与超长部分 */
function sanitizeFileName(raw: string): string {
  // eslint-disable-next-line no-control-regex -- 控制字符本就是要清除的内容
  const base = basename(String(raw || '')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim()
  if (!base || base === '.' || base === '..') return '未命名文件'
  return base.length > 180 ? base.slice(-180) : base
}

/** 已存在的名字后面追加 (1) (2) … 直到不冲突 */
function dedupeName(dir: string, name: string): string {
  const ext = extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  let candidate = name
  for (let i = 1; i < 1000; i++) {
    if (!existsSync(join(dir, candidate))) return candidate
    candidate = `${stem} (${i})${ext}`
  }
  return `${stem}-${Date.now()}${ext}`
}

/** 字节数转人类可读（满 KB 用 KB、满 MB 用 MB，向上保留一位小数） */
function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** 递归展开目录里的文件（带上限）；单文件直接返回 */
async function collectFiles(
  absPath: string,
  displayName: string,
  out: FlattenedFile[]
): Promise<number> {
  const st = await stat(absPath)
  if (!st.isDirectory()) {
    if (out.length >= MAX_FLATTEN_FILES) return out.length
    out.push({ abs: absPath, rel: displayName, name: displayName, size: Number(st.size) })
    return out.length
  }
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 8 || out.length >= MAX_FLATTEN_FILES) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (out.length >= MAX_FLATTEN_FILES) return
      if (entry.name.startsWith('.')) continue
      const child = join(dir, entry.name)
      const label = prefix ? `${prefix}/${entry.name}` : `${displayName}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(child, label, depth + 1)
      } else if (entry.isFile()) {
        try {
          const s = await stat(child)
          out.push({ abs: child, rel: label, name: entry.name, size: Number(s.size) })
        } catch {
          // 忽略读取不到的文件
        }
      }
    }
  }
  await walk(absPath, '', 0)
  return out.length
}

async function dirSize(absPath: string): Promise<number> {
  let total = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 8) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const child = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(child, depth + 1)
      } else {
        try {
          total += Number((await stat(child)).size)
        } catch {
          // 忽略
        }
      }
    }
  }
  await walk(absPath, 0)
  return total
}

/** 本机局域网 IPv4 列表（不含回环与虚拟内部地址） */
function lanIps(): Array<{ ip: string; iface: string }> {
  const result: Array<{ ip: string; iface: string }> = []
  const tables = networkInterfaces()
  for (const [iface, addrs] of Object.entries(tables)) {
    for (const addr of addrs ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        result.push({ ip: addr.address, iface })
      }
    }
  }
  return result
}

/**
 * 局域网共享 / 直传服务（main 进程内）。
 *
 * - 共享：HTTP 服务把已授权路径列给局域网浏览器（带令牌校验），可选允许上传；
 * - 直传：PUT /api/upload 同时作为工具箱之间直传的接收端；
 * - 发现：UDP 广播找到局域网内正在共享的其他工具箱实例。
 */
export class LanTransferService {
  private server: Server | null = null
  private udp: dgram.Socket | null = null
  private token = ''
  private port = 0
  private allowUpload = false
  private saveDir = ''
  private shared: LanSharedEntry[] = []
  private files: FlattenedFile[] = []
  private received: LanReceivedEntry[] = []

  constructor(private readonly deps: LanTransferServiceDeps) {}

  getLocalInfo(): LanLocalInfo {
    const ips = lanIps().map((x) => x.ip)
    return { hostname: hostname(), ips: ips.length > 0 ? ips : ['127.0.0.1'] }
  }

  shareState(): LanShareState {
    if (!this.server) {
      return {
        running: false,
        port: 0,
        token: '',
        urls: [],
        allowUpload: false,
        saveDir: this.deps.defaultSaveDir,
        shared: [],
        received: this.received
      }
    }
    return {
      running: true,
      port: this.port,
      token: this.token,
      urls: this.urls(),
      allowUpload: this.allowUpload,
      saveDir: this.saveDir,
      shared: this.shared,
      received: this.received
    }
  }

  async startShare(options: LanShareOptions): Promise<LanShareState> {
    const paths = Array.isArray(options?.paths) ? options.paths.filter((p) => typeof p === 'string' && p) : []
    if (paths.length === 0) throw new AppError('INVALID_ARG', '请至少选择一个要共享的文件')
    if (this.server) await this.stopShare()

    const files: FlattenedFile[] = []
    const shared: LanSharedEntry[] = []
    for (const p of paths) {
      const abs = resolve(p)
      let st
      try {
        st = await stat(abs)
      } catch {
        throw new AppError('NOT_FOUND', `路径不存在或不可读：${abs}`)
      }
      const name = basename(abs)
      await collectFiles(abs, name, files)
      shared.push({
        path: abs,
        name,
        size: st.isDirectory() ? await dirSize(abs) : Number(st.size),
        isDirectory: st.isDirectory()
      })
    }

    const saveDir = resolve(
      options.saveDir && typeof options.saveDir === 'string' ? options.saveDir : this.deps.defaultSaveDir
    )
    const allowUpload = options.allowUpload === true
    if (allowUpload) {
      try {
        await mkdir(saveDir, { recursive: true })
      } catch (err) {
        this.deps.log?.('lan-save-dir-failed', err)
        throw new AppError('INTERNAL_ERROR', '上传保存目录不可用，请换一个目录')
      }
    }

    const token = randomBytes(4).toString('hex').toUpperCase()
    const server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        try {
          res.destroy()
        } catch {
          // 已关闭
        }
      })
    })
    const port = typeof options.port === 'number' && Number.isInteger(options.port) && options.port > 0 && options.port < 65536 ? options.port : 0

    await new Promise<void>((resolvePromise, reject) => {
      server.once('error', reject)
      server.listen(port, '0.0.0.0', () => resolvePromise())
    }).catch((err) => {
      if (err instanceof Error && err.message.includes('EADDRINUSE')) {
        throw new AppError('INVALID_ARG', '该端口已被占用，请换一个端口')
      }
      throw new AppError('INTERNAL_ERROR', '共享服务启动失败')
    })

    this.server = server
    this.token = token
    this.port = (server.address() as { port: number }).port
    this.allowUpload = allowUpload
    this.saveDir = saveDir
    this.shared = shared
    this.files = files
    this.startDiscovery()
    this.deps.log?.('lan-share-started', { port: this.port, shared: shared.length, allowUpload })
    return this.shareState()
  }

  async stopShare(): Promise<void> {
    const server = this.server
    const udp = this.udp
    this.server = null
    this.udp = null
    this.token = ''
    this.port = 0
    this.shared = []
    this.files = []
    if (server) {
      await new Promise<void>((r) => server.close(() => r()))
    }
    if (udp) {
      await new Promise<void>((r) => {
        try {
          udp.close(() => r())
        } catch {
          r()
        }
      })
    }
    if (server) this.deps.log?.('lan-share-stopped')
  }

  /** 广播发现局域网内正在共享的工具箱实例 */
  discoverPeers(timeoutMs = 1200): Promise<LanPeer[]> {
    return new Promise((resolvePromise) => {
      const peers = new Map<string, LanPeer>()
      const socket = dgram.createSocket('udp4')
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        try {
          socket.close()
        } catch {
          // 已关闭
        }
        resolvePromise([...peers.values()])
      }
      socket.on('error', finish)
      socket.on('message', (buf, rinfo) => {
        try {
          const data = JSON.parse(buf.toString('utf8')) as { app?: string; name?: string; port?: number; version?: string }
          if (data.app !== 'qizuo-toolbox' || typeof data.port !== 'number' || !rinfo.address) return
          const ip = rinfo.address
          if (!peers.has(ip)) {
            peers.set(ip, {
              ip,
              port: data.port,
              name: typeof data.name === 'string' && data.name ? data.name : ip,
              version: typeof data.version === 'string' ? data.version : ''
            })
          }
        } catch {
          // 非工具箱报文，忽略
        }
      })
      socket.bind(() => {
        try {
          socket.setBroadcast(true)
          const payload = Buffer.from(DISCOVERY_REQUEST, 'utf8')
          socket.send(payload, DISCOVERY_PORT, '255.255.255.255')
        } catch {
          finish()
        }
      })
      setTimeout(finish, Math.max(200, Math.min(timeoutMs, 5000)))
    })
  }

  /** 直传文件到对方的共享服务（PUT /api/upload） */
  async sendToPeer(options: LanSendOptions): Promise<LanSendResult> {
    const host = typeof options?.host === 'string' ? options.host.trim() : ''
    const token = typeof options?.token === 'string' ? options.token.trim() : ''
    const port = typeof options?.port === 'number' ? options.port : 0
    const paths = Array.isArray(options?.paths) ? options.paths.filter((p) => typeof p === 'string' && p) : []
    if (!host || !port || !token || paths.length === 0) {
      throw new AppError('INVALID_ARG', '请填写对方地址、端口与连接码，并选择要发送的文件')
    }
    const results: LanSendFileResult[] = []
    for (const p of paths) {
      const abs = resolve(p)
      const name = basename(abs)
      try {
        await this.uploadOne(host, port, token, name, abs)
        results.push({ path: abs, name, ok: true })
      } catch (err) {
        results.push({ path: abs, name, ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
    this.deps.log?.('lan-send-done', { host: `${host}:${port}`, ok: results.every((r) => r.ok), count: results.length })
    return { ok: results.every((r) => r.ok), results }
  }

  private uploadOne(host: string, port: number, token: string, name: string, abs: string): Promise<void> {
    return new Promise((resolvePromise, reject) => {
      const query = `name=${encodeURIComponent(name)}&token=${encodeURIComponent(token)}&from=toolbox`
      const req = httpRequest(
        {
          host,
          port,
          path: `/api/upload?${query}`,
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' }
        },
        (res) => {
          void res.resume()
          if (res.statusCode === 200) resolvePromise()
          else reject(new Error(`对方返回 ${res.statusCode ?? '错误'}`))
        }
      )
      req.setTimeout(SEND_TIMEOUT_MS, () => {
        req.destroy(new Error('发送超时'))
      })
      req.on('error', reject)
      createReadStream(abs)
        .on('error', reject)
        .pipe(req)
    })
  }

  /** 开启 UDP 发现应答（仅在共享运行期间） */
  private startDiscovery(): void {
    const socket = dgram.createSocket('udp4')
    socket.on('error', () => {
      // 端口被占等其他工具占用时，仅影响「被发现」，不影响共享本身
      this.deps.log?.('lan-discovery-error')
    })
    socket.on('message', (_buf, rinfo) => {
      if (!this.server) return
      const reply = Buffer.from(
        JSON.stringify({ app: 'qizuo-toolbox', name: hostname(), port: this.port, version: this.deps.version }),
        'utf8'
      )
      try {
        socket.send(reply, rinfo.port, rinfo.address)
      } catch {
        // 忽略
      }
    })
    socket.bind(DISCOVERY_PORT, () => {
      try {
        socket.setBroadcast(true)
      } catch {
        // 忽略
      }
    })
    this.udp = socket
  }

  private urls(): LanShareUrl[] {
    const list = lanIps()
    if (list.length === 0) {
      const url = `http://127.0.0.1:${this.port}/?token=${this.token}`
      return [{ url, ip: '127.0.0.1', iface: '本机回环' }]
    }
    return list.map((x) => ({
      url: `http://${x.ip}:${this.port}/?token=${this.token}`,
      ip: x.ip,
      iface: x.iface
    }))
  }

  private checkToken(url: string): boolean {
    const token = new URL(url, 'http://x').searchParams.get('token') ?? ''
    return token.length > 0 && token === this.token
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.server) {
      res.statusCode = 404
      res.end('closed')
      return
    }
    const url = req.url ?? '/'
    if (!this.checkToken(url)) {
      res.statusCode = 403
      res.setHeader('content-type', 'text/plain; charset=utf-8')
      res.end('需要正确的访问链接（含连接码）')
      return
    }
    const pathname = new URL(url, 'http://x').pathname
    if (pathname === '/' || pathname === '/index.html') {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(this.renderPage())
      return
    }
    if (pathname === '/download' && req.method === 'GET') {
      const idx = Number(new URL(url, 'http://x').searchParams.get('i') ?? '-1')
      const file = Number.isInteger(idx) && idx >= 0 && idx < this.files.length ? this.files[idx] : null
      if (!file) {
        res.statusCode = 404
        res.end('not found')
        return
      }
      res.setHeader('content-length', file.size)
      res.setHeader(
        'content-disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`
      )
      const stream = createReadStream(file.abs)
      stream.on('error', () => {
        try {
          res.destroy()
        } catch {
          // 已关闭
        }
      })
      stream.pipe(res)
      return
    }
    if (pathname === '/api/upload' && (req.method === 'PUT' || req.method === 'POST')) {
      const sender = req.socket.remoteAddress?.replace('::ffff:', '') ?? ''
      if (!this.allowUpload) {
        res.statusCode = 403
        res.end('对方未开启接收文件')
        return
      }
      const name = sanitizeFileName(new URL(url, 'http://x').searchParams.get('name') ?? '')
      const unique = dedupeName(this.saveDir, name)
      const target = join(this.saveDir, unique)
      const size = await new Promise<number>((resolvePromise, reject) => {
        const out = createWriteStream(target)
        out.on('error', reject)
        req.on('error', reject)
        out.on('finish', () => resolvePromise(Number(out.bytesWritten)))
        req.pipe(out)
      }).catch(async (err) => {
        this.deps.log?.('lan-receive-failed', err)
        res.statusCode = 500
        res.end('save failed')
        return -1
      })
      if (size < 0) return
      this.received.unshift({
        path: target,
        name: unique,
        size,
        from: sender,
        receivedAt: Date.now()
      })
      if (this.received.length > 200) this.received.length = 200
      this.deps.log?.('lan-received', { name: unique, size, from: sender })
      res.statusCode = 200
      res.end('ok')
      return
    }
    res.statusCode = 404
    res.end('not found')
  }

  private renderPage(): string {
    const rows = this.files
      .map(
        (f, i) =>
          `<tr><td class="n"><a href="/download?i=${i}&token=${this.token}">${escapeHtml(f.rel)}</a></td>` +
          `<td class="s">${humanSize(f.size)}</td></tr>`
      )
      .join('\n')
    const upload = this.allowUpload
      ? `<section>
  <h2>发送文件到这台电脑</h2>
  <input id="f" type="file" multiple />
  <button id="up" type="button">上传</button>
  <div id="tip"></div>
</section>`
      : ''
    const script = this.allowUpload
      ? `<script>
const tip = document.getElementById('tip')
document.getElementById('up').addEventListener('click', async () => {
  const files = document.getElementById('f').files
  if (!files.length) { tip.textContent = '请先选择文件'; return }
  let ok = 0
  for (const file of files) {
    tip.textContent = '正在上传 ' + file.name + ' …'
    try {
      const res = await fetch('/api/upload?name=' + encodeURIComponent(file.name) + '&token=${this.token}', {
        method: 'PUT',
        body: file
      })
      if (res.ok) ok++
      else { tip.textContent = '上传失败：' + file.name; return }
    } catch (e) { tip.textContent = '上传失败：' + file.name; return }
  }
  tip.textContent = '完成：成功上传 ' + ok + ' 个文件'
})
</script>`
      : ''
    const totalSize = this.files.reduce((sum, f) => sum + f.size, 0)
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Qizuo 工具箱 · 文件共享</title><style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0 auto;max-width:760px;padding:16px;color:#222}
h1{font-size:20px} h2{font-size:16px;margin:24px 0 8px}
table{width:100%;border-collapse:collapse;font-size:14px}
td{padding:6px 4px;border-bottom:1px solid #eee}
td.s{text-align:right;color:#777;white-space:nowrap}
a{color:#1667d9;text-decoration:none} a:hover{text-decoration:underline}
input[type=file]{margin-right:8px} button{padding:6px 16px;border:0;border-radius:6px;background:#1667d9;color:#fff;cursor:pointer}
#tip{margin-top:8px;color:#555;font-size:13px}
footer{margin-top:28px;color:#999;font-size:12px}
</style></head><body>
<h1>Qizuo 工具箱 · 文件共享</h1>
<p>共 ${this.files.length} 个文件 · 合计 ${humanSize(totalSize)}</p>
<table>${rows || '<tr><td>没有可下载的文件</td></tr>'}</table>
${upload}
<footer>由 Qizuo 工具箱 共享 · 请勿向他人泄露本链接</footer>
${script}
</body></html>`
  }
}
