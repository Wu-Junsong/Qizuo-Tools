/**
 * 极严格的白名单净化器：只「重建」允许的标签与属性，不做「黑名单删除」。
 * 文本全部转义，URL 逐个校验协议，杜绝 <script>、on* 事件、javascript: 伪协议。
 *
 * 说明：DOMPurify 在部分非 Chromium 环境（如 happy-dom）里会静默失效，
 * 因此这里自研一层作为基础防线，DOMPurify 仅作为可选的加强层（见 markdown.ts 的自检）。
 */

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'em',
  'strong',
  'del',
  's',
  'u',
  'mark',
  'small',
  'sub',
  'sup',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'span',
  'div',
  'figure',
  'figcaption',
  'details',
  'summary',
  'dl',
  'dt',
  'dd',
  'kbd',
  'samp',
  'var',
  'abbr',
  'caption'
])

/** 这些标签连内容一起丢弃（脚本/样式等） */
const DROP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'svg',
  'math',
  'noscript',
  'template',
  'title'
])

const VOID_TAGS = new Set(['br', 'hr', 'img'])

/** 允许保留的属性（全局 + 各标签专属） */
const GLOBAL_ATTRS = new Set(['title', 'class'])
const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'target', 'rel']),
  img: new Set(['src', 'alt', 'width', 'height']),
  th: new Set(['colspan', 'rowspan', 'align']),
  td: new Set(['colspan', 'rowspan', 'align']),
  ol: new Set(['start']),
  details: new Set(['open'])
}

const SAFE_SCHEMES = new Set(['http', 'https', 'mailto', 'tel'])
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeAttr(value: string): string {
  return escapeHtml(value)
}

/**
 * 规范化 URL 并校验协议：
 * 先去掉控制字符（防 "java\tscript:" 这类绕过）与首尾空白，再按协议判断；
 * 无协议的相对地址放行，data: 仅允许常见的图片类型。
 */
/** 去掉控制字符（0x00-0x1F、0x7F），防 "java\tscript:" 这类绕过（浏览器会忽略这些字符） */
function stripControlChars(value: string): string {
  let out = ''
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0
    if (code <= 0x1f || code === 0x7f) continue
    out += ch
  }
  return out
}

function safeUrl(value: string, allowDataImage: boolean): string | null {
  const normalized = stripControlChars(value).trim()
  if (normalized.length === 0) return null
  // 协议相对地址（//host/x）继承页面协议，直接拒绝
  if (normalized.startsWith('//')) return null
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(normalized)
  if (!match) return normalized
  const scheme = (match[1] ?? '').toLowerCase()
  if (SAFE_SCHEMES.has(scheme)) return normalized
  if (scheme === 'data' && allowDataImage && SAFE_DATA_IMAGE.test(normalized)) return normalized
  return null
}

export interface SanitizeResult {
  html: string
  headings: { level: number; text: string; id: string }[]
}

function slugify(text: string, index: number): string {
  const ascii = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const base = ascii.length > 0 ? ascii : 'section'
  return `${base}-${index + 1}`
}

/**
 * 净化 HTML：重建为只含白名单标签/属性的字符串。
 * 同时给标题生成 id，并回传标题清单（供大纲使用）。
 */
export function sanitizeHtml(html: string): SanitizeResult {
  const doc = new DOMParser().parseFromString(`<div id="qz-md-root">${html}</div>`, 'text/html')
  const root = doc.getElementById('qz-md-root')
  if (!root) return { html: '', headings: [] }

  const headings: SanitizeResult['headings'] = []
  let headingIndex = 0

  const render = (node: Node): string => {
    // 文本节点
    if (node.nodeType === 3) return escapeHtml(node.textContent ?? '')
    // 注释 / CDATA 等一律丢弃
    if (node.nodeType !== 1) return ''

    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (DROP_WITH_CONTENT.has(tag)) return ''

    const inner = Array.from(el.childNodes).map(render).join('')

    if (!ALLOWED_TAGS.has(tag)) {
      // 未知但无害的标签：保留其文本内容
      return inner
    }

    const attrs: string[] = []
    const extra = TAG_ATTRS[tag]
    for (const name of Array.from(el.attributes)) {
      const attrName = name.name.toLowerCase()
      const raw = name.value
      if (attrName.startsWith('on')) continue
      if (attrName === 'style' || attrName === 'srcset') continue
      const allowed = GLOBAL_ATTRS.has(attrName) || (extra?.has(attrName) ?? false)
      if (!allowed) continue
      if (attrName === 'href' || attrName === 'src') {
        const safe = safeUrl(raw, attrName === 'src')
        if (safe === null) continue
        attrs.push(`${attrName}="${escapeAttr(safe)}"`)
        continue
      }
      attrs.push(`${attrName}="${escapeAttr(raw)}"`)
    }

    if (tag === 'a') {
      const target = el.getAttribute('target')
      if (target === '_blank' && !attrs.some((a) => a.startsWith('rel='))) {
        attrs.push('rel="noopener noreferrer"')
      }
    }

    if (/^h[1-6]$/.test(tag)) {
      const text = (el.textContent ?? '').trim()
      const id = slugify(text, headingIndex)
      headingIndex += 1
      headings.push({ level: Number(tag.slice(1)), text, id })
      attrs.push(`id="${escapeAttr(id)}"`)
    }

    const attrString = attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
    if (VOID_TAGS.has(tag)) return `<${tag}${attrString}>`
    return `<${tag}${attrString}>${inner}</${tag}>`
  }

  const out = Array.from(root.childNodes).map(render).join('')
  return { html: out, headings }
}
