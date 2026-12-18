// Qizuo 工具箱 · 示例插件的 MCP 入口（纯 ESM，无构建步骤）
//
// 约定：
// 1. manifest.json 里用 "mcp": { "enabled": true, "tools": [...] } 声明要暴露的工具；
// 2. 本文件导出 tools（或 createTools(ctx)），键名必须与 manifest 声明的工具名完全一致；
// 3. 只有 manifest 声明过的工具才会被注册——插件多导出的工具一律忽略。
//
// 运行环境：宿主主进程 / MCP stdio CLI（纯 Node），因此这里不能使用 DOM API。

const STORAGE_KEY = 'sample-note'

/** 读取已保存的便签 */
async function readNote(ctx) {
  const saved = await ctx.storage.get(STORAGE_KEY)
  if (saved && typeof saved === 'object' && typeof saved.text === 'string') {
    return saved
  }
  return { text: '', savedAt: null }
}

/** 写入便签 */
async function writeNote(ctx, text) {
  const savedAt = Date.now()
  await ctx.storage.set(STORAGE_KEY, { text, savedAt })
  return savedAt
}

/**
 * 导出工具表。
 * 处理器签名：(args) => string | { content: [...] } | Promise<...>
 */
export const tools = {
  /** 读取当前便签内容 */
  'sample-note-read': async (args, ctx) => {
    const note = await readNote(ctx)
    const suffix = args?.withMeta ? `（保存于 ${new Date(note.savedAt).toLocaleString('zh-CN')}）` : ''
    return `当前便签：${note.text || '（空）'}${suffix}`
  },

  /** 写入便签 */
  'sample-note-write': async (args, ctx) => {
    const text = typeof args?.text === 'string' ? args.text : ''
    if (!text.trim()) throw new Error('text 不能为空')
    const savedAt = await writeNote(ctx, text.trim())
    ctx.logger.info('mcp sample-note-write', text.length)
    return `已保存便签（${new Date(savedAt).toLocaleString('zh-CN')}）：${text.trim()}`
  }
}

/**
 * 需要上下文（storage / logger）时改用工厂函数形式：
 *
 *   export function createTools(ctx) {
 *     return { 'my-tool': async (args) => { ... } }
 *   }
 *
 * 上面的 tools 是简写形式；宿主会自动把上下文作为第二个参数注入处理器。
 */
export function createTools(ctx) {
  return {
    'sample-note-read': (args) => tools['sample-note-read'](args, ctx),
    'sample-note-write': (args) => tools['sample-note-write'](args, ctx)
  }
}
