import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { sanitizeHtml } from './sanitize'

export interface MarkdownHeading {
  level: number
  text: string
  id: string
}

export interface MarkdownResult {
  /** 已净化的 HTML，可直接 v-html 渲染 */
  html: string
  title: string
  headings: MarkdownHeading[]
  /** 中英文混合字数：汉字按字计，英文按词计 */
  words: number
  chars: number
  lines: number
}

/**
 * DOMPurify 自检：部分非 Chromium 环境（happy-dom）里 DOMPurify 会静默失效，
 * 只有自检通过才把它当作「加强层」使用；基础防线始终是自研的白名单净化器。
 */
const domPurifyUsable = ((): boolean => {
  try {
    const probe = DOMPurify.sanitize('<b>x</b><img src="y" onerror="alert(1)">')
    return probe.includes('<b>x</b>') && !/onerror/i.test(probe)
  } catch {
    return false
  }
})()

/** 中英文混合计数：汉字逐字计，英文单词按词计 */
export function countWords(text: string): number {
  const cjk = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length ?? 0
  const latin = text
    .replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ')
    .match(/[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*/g)?.length ?? 0
  return cjk + latin
}

/**
 * Markdown → 安全 HTML。
 * marked 解析 → 自研白名单净化（重建标签/属性、校验 URL 协议）→ 可选 DOMPurify 加强层。
 */
export function renderMarkdown(source: string, fallbackTitle = '未命名文档'): MarkdownResult {
  const raw = marked.parse(source, { gfm: true, async: false, breaks: false }) as string

  const sanitized = sanitizeHtml(raw)
  let html = sanitized.html
  if (domPurifyUsable) {
    try {
      html = DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'rel'] })
    } catch {
      // 净化失败时保留白名单净化结果
    }
  }

  const headings = sanitized.headings
  const title = headings.find((h) => h.level === 1)?.text || fallbackTitle

  // 取纯文本用于统计（HTML 已净化，直接解析取 textContent）
  const textDoc = new DOMParser().parseFromString(`<div id="qz-md-text">${html}</div>`, 'text/html')
  const plain = textDoc.getElementById('qz-md-text')?.textContent ?? ''

  return {
    html,
    title,
    headings,
    words: countWords(plain),
    chars: plain.length,
    lines: source.length === 0 ? 0 : source.split(/\r?\n/).length
  }
}
