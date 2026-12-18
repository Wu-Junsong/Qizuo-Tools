import { describe, expect, it } from 'vitest'
import {
  buildQueryString,
  decodeUrlText,
  encodeUrlText,
  parseUrl,
  type UrlQueryParam
} from './url'

describe('encodeUrlText', () => {
  it('component 模式转义保留字符', () => {
    expect(encodeUrlText('a b&c=d', 'component')).toBe('a%20b%26c%3Dd')
  })

  it('uri 模式保留路径分隔符', () => {
    expect(encodeUrlText('https://a.com/p q?x=1', 'uri')).toBe('https://a.com/p%20q?x=1')
  })
})

describe('decodeUrlText', () => {
  it('正常解码', () => {
    expect(decodeUrlText('a%20b%26c%3Dd', 'component').text).toBe('a b&c=d')
  })

  it('非法序列不整体失败，给出部分结果与提示', () => {
    const r = decodeUrlText('ok%20%E4%B8%AD%ZZ', 'component')
    expect(r.error).not.toBe('')
    expect(r.text).toContain('ok 中')
    expect(r.text).toContain('%ZZ')
  })

  it('plusAsSpace 把 + 还原成空格', () => {
    expect(decodeUrlText('a+b%20c', 'component', true).text).toBe('a b c')
  })
})

describe('parseUrl', () => {
  it('拆解完整 URL', () => {
    const r = parseUrl('https://user@example.com:8443/a/b?x=1&y=%E4%B8%AD#frag')
    expect(r.valid).toBe(true)
    expect(r.protocol).toBe('https:')
    expect(r.host).toBe('example.com')
    expect(r.port).toBe('8443')
    expect(r.pathname).toBe('/a/b')
    expect(r.hash).toBe('frag')
    expect(r.params).toEqual([
      { key: 'x', value: '1' },
      { key: 'y', value: '中' }
    ])
  })

  it('缺少协议时按 https 补齐', () => {
    const r = parseUrl('example.com/a')
    expect(r.valid).toBe(true)
    expect(r.protocol).toBe('https:')
    expect(r.host).toBe('example.com')
  })

  it('空输入与非法输入返回错误', () => {
    expect(parseUrl('').valid).toBe(false)
    expect(parseUrl('   ').error).toBe('请输入 URL')
    expect(parseUrl('http://').valid).toBe(false)
  })
})

describe('buildQueryString', () => {
  const params: UrlQueryParam[] = [
    { key: 'name', value: '张三' },
    { key: 'q', value: 'a b' }
  ]

  it('默认对键值编码', () => {
    expect(buildQueryString(params)).toBe('name=%E5%BC%A0%E4%B8%89&q=a%20b')
  })

  it('可关闭编码并加问号前缀', () => {
    expect(buildQueryString(params, { encode: false, prefix: true })).toBe('?name=张三&q=a b')
  })

  it('空参数返回空串', () => {
    expect(buildQueryString([])).toBe('')
  })
})
