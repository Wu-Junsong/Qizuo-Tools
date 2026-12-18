/**
 * URL 编解码与解析（纯逻辑，渲染层与 MCP 共用）。
 */

/** 编码模式：`component` = encodeURIComponent，`uri` = encodeURI */
export type UrlEncodeMode = 'component' | 'uri'

export interface DecodeResult {
  /** 解码结果（失败时为「尽力解码」的部分结果） */
  text: string
  /** 出错说明；为空表示完全解码成功 */
  error: string
}

export interface UrlQueryParam {
  key: string
  value: string
}

export interface ParsedUrl {
  valid: boolean
  error: string
  /** 协议（含冒号），如 `https:` */
  protocol: string
  /** 主机名或 IP */
  host: string
  /** 端口（未显式指定时为空） */
  port: string
  /** 路径 */
  pathname: string
  /** 查询串（不含 `?`） */
  queryString: string
  /** 解析出的查询参数 */
  params: UrlQueryParam[]
  /** 锚点（不含 `#`） */
  hash: string
  /** 协议 + 主机 + 端口 */
  origin: string
}

/** 按模式编码 */
export function encodeUrlText(text: string, mode: UrlEncodeMode = 'component'): string {
  return mode === 'uri' ? encodeURI(text) : encodeURIComponent(text)
}

/**
 * 按模式解码。
 *
 * 输入含非法转义序列时不会整体失败，而是尽力解码可识别的部分，
 * 并在 `error` 中说明原因（便于工具给出可操作的提示）。
 */
export function decodeUrlText(
  text: string,
  mode: UrlEncodeMode = 'component',
  plusAsSpace = false
): DecodeResult {
  const decoder = mode === 'uri' ? decodeURI : decodeURIComponent
  const source = plusAsSpace ? text.replace(/\+/g, ' ') : text
  try {
    return { text: decoder(source), error: '' }
  } catch {
    const partial = source.replace(/(?:%[0-9A-Fa-f]{2})+/g, (seq) => {
      try {
        return decoder(seq)
      } catch {
        return seq
      }
    })
    return { text: partial, error: '存在无法解码的转义序列，已尽量解码' }
  }
}

/** 解析 URL；失败时 `valid` 为 false 并带上原因 */
export function parseUrl(input: string): ParsedUrl {
  const empty: ParsedUrl = {
    valid: false,
    error: '',
    protocol: '',
    host: '',
    port: '',
    pathname: '',
    queryString: '',
    params: [],
    hash: '',
    origin: ''
  }
  const trimmed = input.trim()
  if (!trimmed) return { ...empty, error: '请输入 URL' }

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    // 已显式带协议却解析失败 → 直接判非法（避免把 `http://` 补成 `https://http//`）
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
      return { ...empty, error: '不是合法的 URL' }
    }
    // 没有协议时按 https 补齐再试一次
    try {
      url = new URL(`https://${trimmed}`)
    } catch {
      return { ...empty, error: '不是合法的 URL' }
    }
  }

  const queryString = url.search.startsWith('?') ? url.search.slice(1) : url.search
  const params: UrlQueryParam[] = []
  if (queryString) {
    for (const part of queryString.split('&')) {
      if (!part) continue
      const idx = part.indexOf('=')
      const rawKey = idx >= 0 ? part.slice(0, idx) : part
      const rawValue = idx >= 0 ? part.slice(idx + 1) : ''
      params.push({
        key: safeDecode(rawKey),
        value: safeDecode(rawValue)
      })
    }
  }

  return {
    valid: true,
    error: '',
    protocol: url.protocol,
    host: url.hostname,
    port: url.port,
    pathname: url.pathname,
    queryString,
    params,
    hash: url.hash.startsWith('#') ? url.hash.slice(1) : url.hash,
    origin: url.origin
  }
}

/** 把查询参数拼成查询串 */
export function buildQueryString(
  params: UrlQueryParam[],
  options: { encode?: boolean; prefix?: boolean } = {}
): string {
  const encode = options.encode !== false
  const body = params
    .filter((p) => p.key !== '' || p.value !== '')
    .map((p) => {
      if (!encode) return p.key ? `${p.key}=${p.value}` : p.value
      return `${encodeUrlText(p.key, 'component')}=${encodeUrlText(p.value, 'component')}`
    })
    .join('&')
  if (!body) return ''
  return options.prefix ? `?${body}` : body
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value
  }
}
