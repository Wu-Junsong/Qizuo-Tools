import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolvePluginAsset } from './plugin-asset'

const roots: string[] = []

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root) rmSync(root, { recursive: true, force: true })
  }
})

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'qizuo-asset-'))
  roots.push(root)
  const pluginDir = join(root, 'demo')
  mkdirSync(pluginDir, { recursive: true })
  writeFileSync(join(pluginDir, 'main.js'), 'export function mount() {}\n')
  writeFileSync(join(pluginDir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(pluginDir, 'secret.txt'), 'not allowed')
  writeFileSync(join(root, 'qizuo.db'), 'db')
  return root
}

describe('resolvePluginAsset（qizuo-plugin:// 解析）', () => {
  it('合法资源返回绝对路径与 MIME', () => {
    const root = makeRoot()
    const js = resolvePluginAsset(root, 'qizuo-plugin://demo/main.js')
    expect(js).toMatchObject({
      ok: true,
      status: 200,
      mime: 'text/javascript; charset=utf-8',
      filePath: join(root, 'demo', 'main.js')
    })
    expect(resolvePluginAsset(root, 'qizuo-plugin://demo/icon.svg')).toMatchObject({
      ok: true,
      mime: 'image/svg+xml'
    })
  })

  it('路径穿越被拒绝（编码与解码形式）', () => {
    const root = makeRoot()
    expect(resolvePluginAsset(root, 'qizuo-plugin://demo/%2e%2e/qizuo.db').ok).toBe(false)
    expect(resolvePluginAsset(root, 'qizuo-plugin://demo/..%2f..%2fqizuo.db').ok).toBe(false)
    expect(resolvePluginAsset(root, 'qizuo-plugin://demo/../../qizuo.db').ok).toBe(false)
    expect(resolvePluginAsset(root, 'qizuo-plugin://demo/%2e%2e%2fmain.js').ok).toBe(false)
  })

  it('扩展名白名单、缺失文件与非法插件 ID', () => {
    const root = makeRoot()
    expect(resolvePluginAsset(root, 'qizuo-plugin://demo/secret.txt').status).toBe(403)
    expect(resolvePluginAsset(root, 'qizuo-plugin://demo/missing.js').status).toBe(404)
    expect(resolvePluginAsset(root, 'qizuo-plugin://Bad_ID/main.js').status).toBe(403)
    expect(resolvePluginAsset(root, 'qizuo-plugin://demo/').status).toBe(404)
    expect(resolvePluginAsset(root, 'https://demo/main.js').status).toBe(400)
  })
})
