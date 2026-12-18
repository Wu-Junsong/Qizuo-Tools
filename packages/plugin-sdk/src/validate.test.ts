import { describe, expect, it } from 'vitest'
import {
  MSG,
  validateManifest,
  entryMissingError,
  duplicateIdError,
  coversAllPlatforms,
  describePlatforms,
  manifestErrorToImportMessage,
  fmt,
  type ToolManifest
} from './index'

const validManifest: ToolManifest = {
  schemaVersion: 1,
  id: 'json-formatter',
  name: 'JSON 格式化',
  description: '格式化与校验 JSON',
  icon: 'braces',
  category: 'dev',
  version: '1.0.0',
  author: '官方',
  platforms: 'all',
  capabilities: [],
  builtin: true
}

describe('validateManifest', () => {
  it('接受合法 manifest', () => {
    const res = validateManifest(validManifest)
    expect(res.ok).toBe(true)
  })

  it('INVALID_STRUCTURE：非对象 / id 不合法 / 名称超长', () => {
    expect(validateManifest(null).ok).toBe(false)
    const badId = { ...validManifest, id: 'Bad_ID' }
    const r1 = validateManifest(badId)
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.code).toBe('INVALID_STRUCTURE')
    const longName = { ...validManifest, name: '一二三四五六七八九十十一十二十三' }
    const r2 = validateManifest(longName)
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.message).toContain('name')
  })

  it('INVALID_STRUCTURE：未知能力 / capabilities 缺 reason / resetLabel 超长', () => {
    const r1 = validateManifest({
      ...validManifest,
      capabilities: [{ id: 'teleport', reason: '未知能力测试' }]
    })
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.code).toBe('INVALID_STRUCTURE')

    const r2 = validateManifest({
      ...validManifest,
      capabilities: [{ id: 'storage', reason: '短' }]
    })
    expect(r2.ok).toBe(false)

    const r3 = validateManifest({ ...validManifest, resetLabel: '一二三四五六七八九' })
    expect(r3.ok).toBe(false)
  })

  it('UNSUPPORTED_VERSION：schemaVersion !== 1', () => {
    const res = validateManifest({ ...validManifest, schemaVersion: 2 })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('UNSUPPORTED_VERSION')
  })

  it('PLATFORM_UNSUPPORTED：platforms 不含当前平台', () => {
    const res = validateManifest({ ...validManifest, platforms: ['darwin'] }, { platform: 'win32' })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.code).toBe('PLATFORM_UNSUPPORTED')
      expect(res.message).toContain('macOS')
    }
  })

  it('ENTRY_MISSING / DUPLICATE_ID 辅助错误与导入文案', () => {
    expect(entryMissingError().code).toBe('ENTRY_MISSING')
    expect(duplicateIdError().code).toBe('DUPLICATE_ID')
    expect(manifestErrorToImportMessage('INVALID_STRUCTURE')).toBe('导入失败：插件结构不合法')
    expect(manifestErrorToImportMessage('UNSUPPORTED_VERSION')).toBe('导入失败：插件版本不支持')
    expect(manifestErrorToImportMessage('PLATFORM_UNSUPPORTED')).toBe('导入失败：当前平台不支持该插件')
    expect(manifestErrorToImportMessage('DUPLICATE_ID')).toContain('已存在同 ID 的插件')
  })
})

describe('MSG 文案与 PRD §7.7 一致', () => {
  it('关键文案逐字一致', () => {
    expect(MSG.SEARCH_EMPTY).toBe('没有找到相关工具')
    expect(MSG.PERM_TITLE).toBe('“{tool}”想要使用{cap}')
    expect(MSG.PERM_DENIED).toBe(
      '未授权{cap}，本次会话内该功能不可用；可在“工具管理 → 该工具详情”里重新授予'
    )
    expect(MSG.KV_QUOTA).toBe('该工具保存的数据已达上限（5MB），请先清理部分数据')
    expect(MSG.KV_ITEM_TOO_LARGE).toBe('单条数据不能超过 1MB')
    expect(MSG.TOOL_ERROR_TITLE).toBe('该工具发生错误')
    expect(MSG.TOOL_ERROR_SUB).toBe('只影响这个工具，其他工具可正常使用')
    expect(MSG.SHORTCUT_TAKEN).toBe('快捷键已被占用，请换一个组合')
    expect(MSG.TRAY_MINIMIZED_HINT).toBe('Qizuo 已最小化到托盘，右键托盘图标可退出')
    expect(MSG.UNINSTALL_ACK).toBe('我已知晓：将永久删除全部数据且不可恢复')
    expect(MSG.DB_CORRUPT_NOTICE).toBe('检测到本地数据损坏，已备份原文件并恢复默认设置')
    expect(MSG.UPGRADED_NOTICE).toBe('已安装 v{version}，你的设置、收藏与本地插件已保留')
    expect(MSG.TOOL_RESET_DONE).toBe('已重置本次输入与结果')
    expect(fmt(MSG.UPGRADED_NOTICE, { version: '1.2.0' })).toBe(
      '已安装 v1.2.0，你的设置、收藏与本地插件已保留'
    )
  })
})

describe('平台支持（describePlatforms / coversAllPlatforms）', () => {
  it('describePlatforms 输出中文平台描述', () => {
    expect(describePlatforms('all')).toBe('Windows / macOS')
    expect(describePlatforms(['win32', 'darwin'])).toBe('Windows / macOS')
    expect(describePlatforms(['win32'])).toBe('仅 Windows')
    expect(describePlatforms(['darwin'])).toBe('仅 macOS')
    expect(describePlatforms([])).toBe('未声明')
  })

  it('coversAllPlatforms 区分全平台与单平台', () => {
    expect(coversAllPlatforms('all')).toBe(true)
    expect(coversAllPlatforms(['win32', 'darwin'])).toBe(true)
    expect(coversAllPlatforms(['win32'])).toBe(false)
    expect(coversAllPlatforms(['darwin'])).toBe(false)
  })

  it('单平台声明在另一平台校验失败，并给出平台名', () => {
    const onlyMac = validateManifest({ ...validManifest, platforms: ['darwin'] }, { platform: 'win32' })
    expect(onlyMac.ok).toBe(false)
    if (!onlyMac.ok) {
      expect(onlyMac.code).toBe('PLATFORM_UNSUPPORTED')
      expect(onlyMac.message).toContain('macOS')
      expect(onlyMac.message).not.toContain('Windows')
    }
    const onlyWin = validateManifest({ ...validManifest, platforms: ['win32'] }, { platform: 'darwin' })
    expect(onlyWin.ok).toBe(false)
    if (!onlyWin.ok) expect(onlyWin.message).toContain('Windows')

    // 双平台在两边都通过
    expect(validateManifest({ ...validManifest, platforms: ['win32', 'darwin'] }, { platform: 'win32' }).ok).toBe(true)
    expect(validateManifest({ ...validManifest, platforms: ['win32', 'darwin'] }, { platform: 'darwin' }).ok).toBe(true)
  })

  it('空 platforms 属结构不合法', () => {
    const res = validateManifest({ ...validManifest, platforms: [] })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('INVALID_STRUCTURE')
  })
})

describe('MCP 声明校验', () => {
  const withMcp = (mcp: unknown): Record<string, unknown> => ({ ...validManifest, mcp })

  it('接受合法的 MCP 声明', () => {
    const res = validateManifest(
      withMcp({
        enabled: true,
        tools: [
          {
            name: 'demo-tool',
            description: '一个演示用的 MCP 工具',
            inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
          }
        ]
      })
    )
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.manifest.mcp?.enabled).toBe(true)
      expect(res.manifest.mcp?.tools?.[0]?.name).toBe('demo-tool')
      expect(res.manifest.mcp?.tools?.[0]?.inputSchema?.type).toBe('object')
    }
  })

  it('enabled=false 时允许不带工具', () => {
    const res = validateManifest(withMcp({ enabled: false }))
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.manifest.mcp?.enabled).toBe(false)
  })

  it('enabled=true 但没有工具 → 结构不合法', () => {
    const res = validateManifest(withMcp({ enabled: true }))
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('必须声明至少一个工具')
  })

  it('工具名不合法 / 重复 / 缺描述 → 结构不合法', () => {
    const bad = validateManifest(
      withMcp({ enabled: true, tools: [{ name: 'Bad Name', description: '名称非法的情况' }] })
    )
    expect(bad.ok).toBe(false)

    const dup = validateManifest(
      withMcp({
        enabled: true,
        tools: [
          { name: 'same-tool', description: '第一个工具描述' },
          { name: 'same-tool', description: '重复的工具描述' }
        ]
      })
    )
    expect(dup.ok).toBe(false)
    if (!dup.ok) expect(dup.message).toContain('重复')

    const shortDesc = validateManifest(
      withMcp({ enabled: true, tools: [{ name: 'ok-tool', description: '短' }] })
    )
    expect(shortDesc.ok).toBe(false)
  })

  it('mcp 不是对象 / enabled 不是布尔 → 结构不合法', () => {
    expect(validateManifest(withMcp('yes')).ok).toBe(false)
    expect(validateManifest(withMcp({ enabled: 'yes' })).ok).toBe(false)
  })

  it('未声明 mcp 的 manifest 不带该字段', () => {
    const res = validateManifest(validManifest)
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.manifest.mcp).toBeUndefined()
  })
})
