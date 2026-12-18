import { describe, expect, it } from 'vitest'
import {
  buildEsArgs,
  buildEverythingHealthUrl,
  buildEverythingUrl,
  diagnoseEsFailure,
  ES_ERROR_HINTS,
  formatSize,
  parseEsOutput,
  parseEverythingJson
} from './everything'

describe('parseEsOutput', () => {
  it('每行解析一个完整路径', () => {
    const stdout = ['C:\\a\\b.txt', 'D:\\c\\d.png', ''].join('\n')
    const hits = parseEsOutput(stdout)
    expect(hits).toHaveLength(2)
    expect(hits[0]?.name).toBe('b.txt')
    expect(hits[0]?.folder).toBe('C:\\a')
    expect(hits[1]?.path).toBe('D:\\c\\d.png')
  })

  it('兼容正斜杠路径', () => {
    const hits = parseEsOutput('/home/x/y.txt')
    expect(hits[0]?.name).toBe('y.txt')
    expect(hits[0]?.folder).toBe('/home/x')
  })

  it('空输出返回空数组', () => {
    expect(parseEsOutput('')).toEqual([])
  })
})

describe('parseEverythingJson', () => {
  it('解析 HTTP Server 的 JSON', () => {
    const body = JSON.stringify({
      totalResults: 2,
      results: [
        { type: 'file', name: 'a.txt', path: 'C:\\x\\a.txt', size: 120, date_modified: '2026-01-01' },
        { type: 'folder', name: 'sub', path: 'C:\\x\\sub', size: 0, date_modified: '' }
      ]
    })
    const hits = parseEverythingJson(body)
    expect(hits).toHaveLength(2)
    expect(hits[0]?.name).toBe('a.txt')
    expect(hits[0]?.size).toBe(120)
    expect(hits[1]?.type).toBe('folder')
  })

  it('非法 JSON 返回空数组', () => {
    expect(parseEverythingJson('not json')).toEqual([])
  })

  it('缺少 results 字段返回空数组', () => {
    expect(parseEverythingJson('{}')).toEqual([])
  })
})

describe('buildEverythingUrl', () => {
  it('拼出带 search 与 json 参数的地址', () => {
    const url = buildEverythingUrl(80, 'report 2026')
    expect(url.startsWith('http://localhost:80/?')).toBe(true)
    expect(url).toContain('search=report+2026')
    expect(url).toContain('json=1')
  })
})

describe('buildEsArgs', () => {
  it('查询词放在最后', () => {
    const args = buildEsArgs('foo', 50)
    expect(args[args.length - 1]).toBe('foo')
    expect(args).toContain('-max-results')
    expect(args).toContain('50')
  })
})

describe('formatSize', () => {
  it('无大小信息时显示占位符', () => {
    expect(formatSize(0)).toBe('—')
    expect(formatSize(2048)).toBe('2.0 KB')
  })
})

describe('buildEverythingHealthUrl', () => {
  it('构造空查询 + 只取 1 条的探测地址', () => {
    const url = buildEverythingHealthUrl(80)
    expect(url.startsWith('http://localhost:80/?')).toBe(true)
    expect(url).toContain('json=1')
    expect(url).toContain('count=1')
  })
})

describe('diagnoseEsFailure', () => {
  it('Everything 未运行时归类为 not-running', () => {
    expect(diagnoseEsFailure('Everything IPC window not found', 1)).toBe('not-running')
    expect(diagnoseEsFailure('找不到 Everything 的窗口', 1)).toBe('not-running')
  })

  it('其他错误归类为 other', () => {
    expect(diagnoseEsFailure('unknown option', 2)).toBe('other')
    expect(diagnoseEsFailure('', 1)).toBe('other')
  })

  it('错误文案是可直接展示的中文提示', () => {
    expect(ES_ERROR_HINTS.notRunning).toContain('Everything')
    expect(ES_ERROR_HINTS.notRunning).toContain('启动')
  })
})
