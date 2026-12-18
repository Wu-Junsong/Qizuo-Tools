import { describe, expect, it } from 'vitest'
import { countWords, renderMarkdown } from './markdown'

describe('renderMarkdown', () => {
  it('渲染标题、列表与代码块', () => {
    const result = renderMarkdown('# 标题\n\n- 一\n- 二\n\n```ts\nconst a = 1\n```')
    expect(result.title).toBe('标题')
    expect(result.html).toContain('<h1')
    expect(result.html).toContain('<li>')
    expect(result.html).toContain('<pre>')
    expect(result.headings).toHaveLength(1)
    expect(result.headings[0]?.level).toBe(1)
    expect(result.headings[0]?.id).toBeTruthy()
  })

  it('净化脚本与事件属性，避免 XSS', () => {
    const result = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n正常文本')
    expect(result.html).not.toContain('<script')
    expect(result.html).not.toContain('onerror')
    expect(result.html).toContain('正常文本')
  })

  it('没有一级标题时用文件名兜底', () => {
    const result = renderMarkdown('## 只有二级标题', 'README.md')
    expect(result.title).toBe('README.md')
    expect(result.headings).toHaveLength(1)
  })

  it('统计行数与字数', () => {
    const result = renderMarkdown('第一行\n第二行 hello world', 'a.md')
    expect(result.lines).toBe(2)
    expect(result.words).toBeGreaterThan(0)
  })
})

describe('countWords', () => {
  it('汉字按字、英文按词', () => {
    expect(countWords('你好世界')).toBe(4)
    expect(countWords('hello world')).toBe(2)
    expect(countWords('你好 hello')).toBe(3)
    expect(countWords('')).toBe(0)
  })
})
