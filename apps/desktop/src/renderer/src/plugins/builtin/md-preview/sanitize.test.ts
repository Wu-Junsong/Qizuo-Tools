import { describe, expect, it } from 'vitest'
import { sanitizeHtml } from './sanitize'

describe('sanitizeHtml', () => {
  it('丢弃脚本与样式内容', () => {
    const result = sanitizeHtml('<script>alert(1)</script><style>body{}</style><p>正文</p>')
    expect(result.html).not.toContain('script')
    expect(result.html).not.toContain('style')
    expect(result.html).toContain('<p>正文</p>')
  })

  it('移除 on* 事件属性', () => {
    const result = sanitizeHtml('<img src="x.png" onerror="alert(1)" onload="alert(2)">')
    expect(result.html).not.toContain('onerror')
    expect(result.html).not.toContain('onload')
    expect(result.html).toContain('src="x.png"')
  })

  it('拦截 javascript: 伪协议', () => {
    const result = sanitizeHtml('<a href="javascript:alert(1)">点我</a>')
    expect(result.html).not.toContain('javascript')
    expect(result.html).toContain('点我')
  })

  it('拦截带控制字符的伪协议绕过', () => {
    const result = sanitizeHtml('<a href="java\tscript:alert(1)">x</a>')
    expect(result.html.toLowerCase()).not.toContain('javascript')
  })

  it('放行正常链接与相对图片', () => {
    const result = sanitizeHtml('<a href="https://example.com">外链</a><img src="./a.png">')
    expect(result.html).toContain('href="https://example.com"')
    expect(result.html).toContain('src="./a.png"')
  })

  it('转义文本中的尖括号', () => {
    const result = sanitizeHtml('<p>1 < 2 & 3 > 2</p>')
    expect(result.html).toContain('&lt;')
    expect(result.html).toContain('&amp;')
  })

  it('为标题生成 id 并回传大纲', () => {
    const result = sanitizeHtml('<h1>标题一</h1><h2>标题二</h2>')
    expect(result.headings).toHaveLength(2)
    expect(result.headings[0]?.level).toBe(1)
    expect(result.headings[0]?.id).toBeTruthy()
    expect(result.html).toContain(`id="${result.headings[0]?.id}"`)
  })

  it('未知的无害标签保留其文本', () => {
    const result = sanitizeHtml('<custom-tag>保留文字</custom-tag>')
    expect(result.html).toBe('保留文字')
  })
})
