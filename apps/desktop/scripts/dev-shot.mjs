/**
 * 开发期辅助：用 Chrome DevTools Protocol 给运行中的应用截图。
 * 用法：node scripts/dev-shot.mjs <hash-route> <输出 png> [等待毫秒] [目标 title]
 * 需要应用以 --remote-debugging-port=9222 启动。
 */
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const wsPath = join(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../../node_modules/.pnpm/ws@8.23.3/node_modules/ws/index.js'
)
const WebSocket = require(wsPath)

const route = process.argv[2] ?? '/'
const out = process.argv[3] ?? 'shot.png'
const wait = Number(process.argv[4] ?? 1500)
// 第 4 个参数为期望的页面标题（精确匹配）；默认取主窗口「Qizuo 工具箱」
const wantTitle = process.argv[5] ?? 'Qizuo 工具箱'
// 第 5 个参数为调试端口，默认 9222
const port = process.argv[6] ?? '9222'

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`)
  const list = await res.json()
  return list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
}

async function findTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const pages = await listTargets()
      const matched = pages.find((t) => t.title === wantTitle)
      if (matched) return matched
      const fallback = pages.find((t) => t.title.endsWith(wantTitle))
      if (fallback) return fallback
    } catch {
      // 还没起来，继续等
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`未找到标题为「${wantTitle}」的调试目标`)
}

const target = await findTarget()
const ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 })

let id = 0
const pending = new Map()

ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg)
    pending.delete(msg.id)
  }
})

function send(method, params = {}) {
  const msgId = ++id
  return new Promise((resolve) => {
    pending.set(msgId, resolve)
    ws.send(JSON.stringify({ id: msgId, method, params }))
  })
}

await new Promise((resolve) => ws.on('open', resolve))
await send('Page.enable')
await send('Runtime.enable')

const wantHash = `#${route}`
// 触发 hash 路由跳转并等待生效；hash 未变则重试
let current = ''
for (let i = 0; i < 3; i++) {
  await send('Runtime.evaluate', {
    expression: `(() => { const h = ${JSON.stringify(wantHash)}; if (location.hash !== h) { location.hash = h } return location.hash })()`,
    returnByValue: true
  })
  await new Promise((r) => setTimeout(r, 600))
  const now = await send('Runtime.evaluate', { expression: 'location.hash', returnByValue: true })
  current = now.result?.result?.value ?? ''
  if (current === wantHash) break
}
if (current !== wantHash) {
  console.warn(`⚠️ 路由未切换，当前 ${current}，期望 ${wantHash}`)
}

await new Promise((r) => setTimeout(r, wait))
const now = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })
const title = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true })
console.log('当前地址', now.result?.result?.value)
console.log('页面标题', title.result?.result?.value)
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
if (!shot.result?.data) throw new Error('截图失败')
writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
console.log(`已保存 ${out}`)
ws.close()
