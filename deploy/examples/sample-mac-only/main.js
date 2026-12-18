// Qizuo 工具箱 · 单平台示例插件（仅 macOS）
//
// 演示「只支持一个平台」的完整写法：
// 1) manifest.json 里 "platforms": ["darwin"] —— 在 Windows 上导入会被拒绝，
//    提示「导入失败：当前平台不支持该插件（仅支持 macOS）」；
// 2) main.js 里用 ctx.systemInfo.get().platform 做运行时判断，
//    在不支持的平台给出友好提示而不是抛错白屏。
// 详见 docs/plugin-dev-guide.md §4.3「平台支持」。

let host = null
let toolCtx = null

function render(html) {
  if (!host) return
  host.innerHTML = `<style>
    .mac-only { display: flex; flex-direction: column; gap: 12px; color: var(--qz-text, #1c1c1e); }
    .mac-only__title { font-size: 15px; font-weight: 600; }
    .mac-only__hint { margin: 0; font-size: 13px; line-height: 1.6; color: var(--qz-text-2, #6e6e73); }
    .mac-only__code { font-family: var(--qz-mono, monospace); font-size: 12px; background: var(--qz-surface-2, #f2f2f7); padding: 8px 10px; border-radius: 8px; }
  </style>
  <div class="mac-only">${html}</div>`
}

export async function mount(el, ctx) {
  host = el
  toolCtx = ctx
  toolCtx.logger.info('sample-mac-only mounted')

  // 运行时平台判断（需在 manifest 声明 systemInfo 能力）
  let platform = 'unknown'
  try {
    const info = await ctx.systemInfo.get()
    platform = info.platform
  } catch (err) {
    toolCtx.logger.warn('读取平台信息失败', err)
    platform = 'unknown'
  }

  if (platform !== 'darwin') {
    render(`
      <p class="mac-only__title">当前系统不是 macOS</p>
      <p class="mac-only__hint">
        本工具仅支持 macOS。宿主在导入时已按 <code>manifest.platforms</code> 校验过，
        这里再做一次运行时判断，是为了应对插件文件被手工拷入等特殊情况。
      </p>
    `)
    return
  }

  render(`
    <p class="mac-only__title">已在 macOS 上启用</p>
    <p class="mac-only__hint">
      当前平台：${platform}。单平台插件可以在这里放置 macOS 专属逻辑
      （例如调用系统命令、读取 ~/Library 路径、使用 Cmd 快捷键等）。
    </p>
    <div class="mac-only__code">ctx.systemInfo.get().platform === 'darwin'</div>
  `)
}

export function unmount() {
  if (host) host.innerHTML = ''
  host = null
  toolCtx = null
}
