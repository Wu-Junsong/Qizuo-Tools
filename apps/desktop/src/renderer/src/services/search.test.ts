import { describe, expect, it } from 'vitest'
import type { PluginDescriptor, ToolManifest } from '@qizuo/plugin-sdk'
import { countByCategory, scoreTool, searchTools, sortTools } from './search'

function makeDescriptor(partial: Partial<ToolManifest> & { id: string }, overrides: Partial<PluginDescriptor> = {}): PluginDescriptor {
  const manifest: ToolManifest = {
    schemaVersion: 1,
    id: partial.id,
    name: partial.name ?? partial.id,
    description: partial.description ?? '描述',
    icon: 'puzzle',
    category: partial.category ?? 'dev',
    version: '1.0.0',
    author: '官方',
    platforms: 'all',
    capabilities: [],
    builtin: true,
    ...(partial.alias ? { alias: partial.alias } : {})
  }
  return {
    manifest,
    kind: 'builtin',
    enabled: true,
    trusted: true,
    platformSupported: true,
    ...overrides
  }
}

describe('searchTools / scoreTool', () => {
  const tools: PluginDescriptor[] = [
    makeDescriptor({ id: 'json-formatter', name: 'JSON 格式化', description: '格式化与校验 JSON', alias: ['json', '美化', '格式化'] }),
    makeDescriptor({ id: 'image-compressor', name: '图片压缩', description: '批量压缩与格式转换', category: 'media', alias: ['compress', '压缩'] }),
    makeDescriptor({ id: 'todo-notes', name: '待办便签', description: '随手记录待办事项', category: 'system', alias: ['todo', '便签'] }),
    makeDescriptor({ id: 'disabled-tool', name: 'JSON 已停用', description: '停用的工具' }, { enabled: false }),
    makeDescriptor({ id: 'mac-only', name: '仅 Mac 工具', description: '平台限制' }, { platformSupported: false })
  ]

  it('权重：名称 > alias > 描述 > 分类', () => {
    const desc = tools[0] as PluginDescriptor
    expect(scoreTool(desc, 'json 格式化')).toBeGreaterThan(0)
    expect(scoreTool(desc, 'JSON')).toBeGreaterThanOrEqual(100)
    expect(scoreTool(desc, '美化')).toBe(70)
    expect(scoreTool(desc, '校验')).toBe(40)
    expect(scoreTool(desc, '开发辅助')).toBe(20)
    expect(scoreTool(desc, '不存在的词')).toBe(0)
  })

  it('只返回已启用且平台支持的插件；按分数降序', () => {
    const res = searchTools(tools, 'json')
    expect(res.map((p) => p.manifest.id)).toEqual(['json-formatter'])
    expect(searchTools(tools, '美化').map((p) => p.manifest.id)).toEqual(['json-formatter'])
    expect(searchTools(tools, '便签').map((p) => p.manifest.id)).toEqual(['todo-notes'])
    expect(searchTools(tools, '压缩').map((p) => p.manifest.id)).toEqual(['image-compressor'])
    expect(searchTools(tools, '仅 Mac')).toEqual([])
    expect(searchTools(tools, '   ')).toEqual([])
  })

  it('60 个工具搜索响应 < 100ms（性能断言）', () => {
    const many: PluginDescriptor[] = Array.from({ length: 60 }, (_, i) =>
      makeDescriptor({
        id: `tool-${String(i + 1).padStart(2, '0')}`,
        name: `工具 ${i + 1}`,
        description: `第 ${i + 1} 个测试工具`,
        alias: [`alias${i}`, '测试']
      })
    )
    const start = performance.now()
    const res = searchTools(many, '测试')
    const cost = performance.now() - start
    expect(res.length).toBe(60)
    expect(cost).toBeLessThan(100)
  })
})

describe('sortTools', () => {
  it('收藏在前（按收藏顺序）→ 最近（按最近顺序）→ 名称', () => {
    const tools = [
      makeDescriptor({ id: 'alpha', name: 'Alpha' }),
      makeDescriptor({ id: 'beta', name: 'Beta' }),
      makeDescriptor({ id: 'gamma', name: 'Gamma' }),
      makeDescriptor({ id: 'delta', name: 'Delta' }),
      makeDescriptor({ id: 'off', name: 'Off' }, { enabled: false })
    ]
    const sorted = sortTools(tools, {
      favorites: ['gamma', 'alpha'],
      recent: [{ id: 'beta', at: 2 }, { id: 'alpha', at: 1 }]
    })
    expect(sorted.map((p) => p.manifest.id)).toEqual(['gamma', 'alpha', 'beta', 'delta'])
  })

  it('countByCategory 只统计已启用且平台支持的插件', () => {
    const counts = countByCategory([
      makeDescriptor({ id: 'a', category: 'dev' }),
      makeDescriptor({ id: 'b', category: 'dev' }),
      makeDescriptor({ id: 'c', category: 'media' }, { enabled: false }),
      makeDescriptor({ id: 'd', category: 'text' }, { platformSupported: false })
    ])
    expect(counts).toEqual({ dev: 2 })
  })
})
