// Qizuo 工具箱 · 示例插件（纯 ESM，无构建步骤，不依赖任何 npm 包）
// 入口约定：export [async] function mount(el, ctx)；可选 export function unmount()
// 能力声明见 manifest.json：storage（本地存储）+ notification（系统通知）

const STORAGE_KEY = 'sample-note'

let host = null
let toolCtx = null
let state = { text: '', savedAt: null, total: 0, system: null, status: '', platformLabel: '读取中…' }
let statusKind = ''

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;'
      case '<': return '&lt;'
      case '>': return '&gt;'
      case '"': return '&quot;'
      default: return '&#39;'
    }
  })
}

function formatTime(ts) {
  if (!ts) return '尚未保存'
  try {
    return new Date(ts).toLocaleString()
  } catch {
    return String(ts)
  }
}

function render() {
  if (!host || !toolCtx) return
  const platform = state.system
    ? `${state.system.platform} · Qizuo v${state.system.appVersion}`
    : '读取中…'
  host.innerHTML = `
    <style>
      .sample-note { display: flex; flex-direction: column; gap: 14px; color: var(--qz-text, #1c1c1e); }
      .sample-note__hint { margin: 0; font-size: 13px; color: var(--qz-text-2, #6e6e73); line-height: 1.6; }
      .sample-note__box { display: flex; flex-direction: column; gap: 8px; padding: 14px; border: 1px solid var(--qz-border, rgba(60,60,67,.12)); border-radius: 12px; background: var(--qz-surface, #fff); }
      .sample-note__label { font-size: 13px; font-weight: 600; }
      .sample-note__textarea { width: 100%; min-height: 96px; resize: vertical; padding: 10px 12px; border: 1px solid var(--qz-border, rgba(60,60,67,.12)); border-radius: 8px; background: var(--qz-bg, #f5f5f7); color: inherit; font: inherit; font-size: 14px; outline: none; }
      .sample-note__textarea:focus { border-color: #0a84ff; }
      .sample-note__row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .sample-note__btn { padding: 7px 14px; border: 1px solid var(--qz-border, rgba(60,60,67,.12)); border-radius: 8px; background: var(--qz-surface, #fff); color: inherit; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
      .sample-note__btn:hover { border-color: #0a84ff; color: #0a84ff; }
      .sample-note__btn--primary { border-color: #0a84ff; background: #0a84ff; color: #fff; }
      .sample-note__btn--primary:hover { background: #0071e3; color: #fff; }
      .sample-note__meta { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 12px; color: var(--qz-text-2, #6e6e73); }
      .sample-note__status { min-height: 18px; font-size: 13px; color: #0a84ff; }
      .sample-note__status--error { color: #ff3b30; }
    </style>
    <div class="sample-note">
      <p class="sample-note__hint">
        这个示例只使用 <code>ctx.storage</code>、<code>ctx.notification</code>、<code>ctx.systemInfo</code> 等受控 API，
        代码完全运行在插件自己的容器 <code>el</code> 内，不触碰宿主页头与菜单。
      </p>
      <div class="sample-note__box">
        <label class="sample-note__label" for="sample-note-input">写一条便签</label>
        <textarea id="sample-note-input" class="sample-note__textarea" placeholder="输入内容后点击保存…">${escapeHtml(state.text)}</textarea>
        <div class="sample-note__row">
          <button type="button" class="sample-note__btn sample-note__btn--primary" data-action="save">保存</button>
          <button type="button" class="sample-note__btn" data-action="notify">发送测试通知</button>
          <button type="button" class="sample-note__btn" data-action="clear">清空示例数据</button>
        </div>
        <div class="sample-note__status ${statusKind === 'error' ? 'sample-note__status--error' : ''}">${escapeHtml(state.status)}</div>
        <div class="sample-note__meta">
          <span>最近保存：${escapeHtml(formatTime(state.savedAt))}</span>
          <span>已存键数量：${state.total}</span>
          <span>运行环境：${escapeHtml(platform)}</span>
          <span>支持平台：${escapeHtml(state.platformLabel)}</span>
        </div>
      </div>
    </div>`

  const textarea = host.querySelector('.sample-note__textarea')
  textarea?.addEventListener('input', (event) => {
    state.text = event.target.value
  })
  host.querySelector('[data-action="save"]')?.addEventListener('click', () => void saveNote())
  host.querySelector('[data-action="notify"]')?.addEventListener('click', () => void sendNotification())
  host.querySelector('[data-action="clear"]')?.addEventListener('click', () => void clearNote())
}

function setStatus(kind, message) {
  statusKind = kind
  state.status = message
  render()
}

async function showError(err) {
  if (toolCtx) toolCtx.logger.error('示例便签出错', err)
  setStatus('error', err && err.message ? err.message : String(err))
}

async function loadData() {
  try {
    const saved = await toolCtx.storage.get(STORAGE_KEY)
    if (saved && typeof saved === 'object') {
      state.text = typeof saved.text === 'string' ? saved.text : ''
      state.savedAt = typeof saved.savedAt === 'number' ? saved.savedAt : null
    }
    state.total = (await toolCtx.storage.keys()).length
  } catch (err) {
    await showError(err)
  }
  try {
    state.system = await toolCtx.systemInfo.get()
    // 平台标签：manifest 声明 "all"，这里展示当前运行平台，
    // 演示单平台插件应如何按 platform 判断降级（详见开发指南 §4.3.3）
    state.platformLabel =
      state.system.platform === 'darwin' ? 'Windows / macOS（当前：macOS）' : 'Windows / macOS（当前：Windows）'
  } catch {
    state.system = null
    state.platformLabel = '未知'
  }
}

async function saveNote() {
  const text = state.text.trim()
  if (!text) {
    setStatus('error', '请先输入便签内容')
    return
  }
  try {
    const savedAt = Date.now()
    await toolCtx.storage.set(STORAGE_KEY, { text, savedAt })
    state.savedAt = savedAt
    state.total = (await toolCtx.storage.keys()).length
    toolCtx.ui.toast('已保存到本地数据库', 'success')
    setStatus('info', '已保存')
  } catch (err) {
    await showError(err)
  }
}

async function sendNotification() {
  try {
    await toolCtx.notification.notify({ title: '示例便签', body: '这是一条来自示例插件的测试通知' })
    setStatus('info', '已发送测试通知（受「系统通知 / 提示音」设置控制）')
  } catch (err) {
    await showError(err)
  }
}

async function clearNote() {
  try {
    await toolCtx.storage.clear()
    state.text = ''
    state.savedAt = null
    state.total = 0
    setStatus('info', '已清空示例数据')
  } catch (err) {
    await showError(err)
  }
}

export async function mount(el, ctx) {
  host = el
  toolCtx = ctx
  statusKind = ''
  state.status = ''
  ctx.logger.info('sample-note mounted')
  render()
  await loadData()
  render()
}

/**
 * 单平台插件的标准写法（当前示例为双平台，故不启用）：
 *
 *   const info = await ctx.systemInfo.get()
 *   if (info.platform !== 'darwin') {
 *     el.innerHTML = '<p>本工具仅支持 macOS</p>'
 *     return
 *   }
 *
 * 宿主只在「能否导入 / 能否启用」层面按 manifest 的 platforms 裁决，
 * 平台专属逻辑需要插件自己判断，见开发指南 §4.3.3。
 */
export function isCurrentPlatformSupported() {
  return state.platformLabel.includes('全部') || state.platformLabel.includes('Windows / macOS')
}

export function unmount() {
  if (toolCtx) toolCtx.logger.info('sample-note unmounted')
  if (host) host.innerHTML = ''
  host = null
  toolCtx = null
}
