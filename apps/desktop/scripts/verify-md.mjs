/**
 * 开发期辅助：驱动 md-preview 插件载入示例文档并进入「分栏」模式，
 * 用于验证「可编辑 + 大纲与正文分开滚动」是否正常。
 * 用法：node scripts/verify-md.mjs <输出 png>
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

const out = process.argv[2] ?? 'md-split.png'

async function listTargets() {
  const res = await fetch('http://127.0.0.1:9222/json/list')
  const list = await res.json()
  return list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
}

let target = null
for (let i = 0; i < 40 && !target; i++) {
  try {
    const pages = await listTargets()
    target = pages.find((t) => t.title === 'Qizuo 工具箱') ?? null
  } catch {
    // 还没起来
  }
  if (!target) await new Promise((r) => setTimeout(r, 500))
}
if (!target) throw new Error('未找到主窗口调试目标')

const ws = new WebSocket(target.webSocketDebuggerUrl, {
  perMessageDeflate: false,
  maxPayload: 256 * 1024 * 1024
})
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
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res.result?.exceptionDetails) {
    throw new Error(res.result.exceptionDetails.exception?.description ?? '执行失败')
  }
  return res.result?.result?.value
}

await new Promise((resolve) => ws.on('open', resolve))
await send('Page.enable')
await send('Runtime.enable')

await evaluate("location.hash = '#/tools/md-preview'")
await new Promise((r) => setTimeout(r, 1200))

const SAMPLE = [
  '# 产品周报',
  '',
  '## 一、本周进展',
  '',
  '完成了插件体系的能力扩展，新增 **file** 路径操作、**process** 外部程序调用与 **localHttp** 本机回环请求三类能力。',
  '',
  '### 1.1 SDK 契约',
  '',
  '- 扩展 FileApi，新增 selectPaths / listDirectory / rename / writeFile',
  '- 新增 ProcessApi 与 LocalHttpApi',
  '- saveFile 返回值由 boolean 改为 string | null（直接给出保存路径）',
  '',
  '## 二、下周计划',
  '',
  '| 模块 | 负责人 | 状态 |',
  '| --- | --- | --- |',
  '| 能力层 | 后端 | 进行中 |',
  '| 插件层 | 前端 | 已完成 |',
  '',
  '## 三、风险与依赖',
  '',
  '> 所有敏感能力首次调用都需要用户明确授权，拒绝后本会话内不再弹窗。',
  '',
  '### 3.1 兼容性',
  '',
  'Electron 主进程与渲染进程保持严格隔离，渲染层禁止直接访问 node:* 与 electron。',
  '',
  '## 四、附录',
  '',
  '### 4.1 能力清单',
  '',
  '1. storage 本地存储',
  '2. file 文件读写',
  '3. clipboard 剪贴板',
  '4. notification 系统通知',
  '5. shell 打开外部链接',
  '6. systemInfo 系统信息',
  '7. image 图片处理',
  '8. screenColor 屏幕取色',
  '9. mcp 外部 MCP 服务',
  '10. process 执行外部程序',
  '11. localHttp 访问本机服务',
  '',
  '### 4.2 备注',
  '',
  '长文本用于验证大纲与正文是否分别独立滚动。'
].join('\n')

// 通过粘贴区载入文档（避免原生文件对话框）
const injected = await evaluate(`(() => {
  const ta = document.querySelector('.md-tool__paste textarea')
  if (!ta) return 'no-textarea'
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
  setter.call(ta, ${JSON.stringify(SAMPLE)})
  ta.dispatchEvent(new Event('input', { bubbles: true }))
  return 'ok'
})()`)
console.log('注入结果', injected)
await new Promise((r) => setTimeout(r, 1500))

// 切到「分栏」模式
const modeResult = await evaluate(`(() => {
  const group = document.querySelector('.md-tool__modes')
  if (!group) return 'no-group'
  const buttons = Array.from(group.querySelectorAll('button'))
  if (buttons.length) {
    const target = buttons.find((b) => b.textContent.includes('分栏'))
    if (!target) return 'no-radio:' + buttons.map((b) => b.textContent.trim()).join('|')
    target.click()
    return 'clicked-button'
  }
  // naive-ui 也可能渲染成 label/div
  const all = Array.from(group.querySelectorAll('*'))
  const target = all.find((b) => b.textContent.trim() === '分栏')
  if (!target) {
    return 'unknown:' + Array.from(group.children).map((c) => c.tagName + '.' + c.className).join('|')
  }
  target.click()
  return 'clicked-generic'
})()`)
console.log('模式切换', modeResult)
await new Promise((r) => setTimeout(r, 900))

// 读取布局与滚动信息
const info = await evaluate(`(() => {
  const desc = (el) => el ? {
    scrollH: el.scrollHeight, clientH: el.clientHeight,
    scrollTop: el.scrollTop, overflowY: getComputedStyle(el).overflowY
  } : null
  const outline = document.querySelector('.md-tool__outline')
  const previewPane = document.querySelector('.md-tool__pane--preview')
  const editorPane = document.querySelector('.md-tool__pane--editor')
  const panes = document.querySelector('.md-tool__panes')
  const body = document.querySelector('.md-tool__body')
  const checked = document.querySelector('.md-tool__modes .n-radio-button--checked')
  return {
    checkedMode: checked ? checked.textContent.trim() : '?',
    outlineCount: outline ? outline.querySelectorAll('button').length : 0,
    body: desc(body),
    panes: desc(panes),
    outline: desc(outline),
    previewPane: desc(previewPane),
    editorPane: desc(editorPane),
    previewHead: (previewPane?.textContent ?? '').trim().slice(0, 40)
  }
})()`)
console.log('布局信息', JSON.stringify(info, null, 2))

// 验证大纲与正文是否独立滚动：滚动正文，不应带动大纲
const scrollCheck = await evaluate(`(() => {
  const preview = document.querySelector('.md-tool__pane--preview')
  const outline = document.querySelector('.md-tool__outline')
  if (!preview || !outline) return 'missing'
  const beforeOutline = outline.scrollTop
  const beforePage = window.scrollY
  preview.scrollTop = 400
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve({
        previewScrollTop: preview.scrollTop,
        outlineScrollTopBefore: beforeOutline,
        outlineScrollTopAfter: outline.scrollTop,
        pageScrollBefore: beforePage,
        pageScrollAfter: window.scrollY,
        outlineScrollable: outline.scrollHeight > outline.clientHeight,
        previewScrollable: preview.scrollHeight > preview.clientHeight
      })
    }, 300)
  })
})()`)
console.log('滚动验证', JSON.stringify(scrollCheck, null, 2))

const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
if (!shot.result?.data) throw new Error('截图失败')
writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
console.log(`已保存 ${out}`)
ws.close()
