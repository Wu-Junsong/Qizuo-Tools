import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LanTransferService } from './lan-transfer-service'

let root: string
let shareDir: string
let receiveDir: string
let fileA: string
let nested: string
let nestedFile: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'qizuo-lan-test-'))
  shareDir = join(root, 'share')
  receiveDir = join(root, 'receive')
  nested = join(shareDir, 'docs')
  mkdirSync(nested, { recursive: true })
  mkdirSync(receiveDir, { recursive: true })
  fileA = join(shareDir, 'hello.txt')
  nestedFile = join(nested, 'nested.md')
  writeFileSync(fileA, 'hello lan')
  writeFileSync(nestedFile, '# nested')
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function makeService(): LanTransferService {
  return new LanTransferService({ defaultSaveDir: receiveDir, version: '0.1.0' })
}

describe('LanTransferService', () => {
  it('getLocalInfo 返回主机名与非空地址列表', () => {
    const info = makeService().getLocalInfo()
    expect(info.hostname.length).toBeGreaterThan(0)
    expect(info.ips.length).toBeGreaterThan(0)
  })

  it('初始状态为未共享', () => {
    const state = makeService().shareState()
    expect(state.running).toBe(false)
    expect(state.urls).toEqual([])
  })

  it('startShare 展开目录、分配端口与令牌；stopShare 后关闭', async () => {
    const svc = makeService()
    let base = ''
    let token = ''
    try {
      const state = await svc.startShare({ paths: [fileA, nested] })
      expect(state.running).toBe(true)
      expect(state.port).toBeGreaterThan(0)
      expect(state.token).toMatch(/^[A-Z0-9]{8}$/)
      expect(state.urls.length).toBeGreaterThan(0)
      // 顶层条目：一个文件 + 一个文件夹
      expect(state.shared).toHaveLength(2)
      expect(state.shared.find((s) => s.isDirectory)?.name).toBe('docs')
      // 浏览器侧展开后是 2 个文件
      const res = await fetch(`http://127.0.0.1:${state.port}/?token=${state.token}`)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain('hello.txt')
      expect(html).toContain('docs/nested.md')
      base = `http://127.0.0.1:${state.port}`
      token = state.token
    } finally {
      await svc.stopShare()
    }
    expect(svc.shareState().running).toBe(false)
    await expect(fetch(`${base}/?token=${token}`)).rejects.toThrow()
  })

  it('令牌校验：无 token / 错 token 拒绝', async () => {
    const svc = makeService()
    try {
      const state = await svc.startShare({ paths: [fileA] })
      const base = `http://127.0.0.1:${state.port}`
      expect((await fetch(`${base}/`)).status).toBe(403)
      expect((await fetch(`${base}/?token=WRONG`)).status).toBe(403)
      expect((await fetch(`${base}/download?i=0&token=WRONG`)).status).toBe(403)
    } finally {
      await svc.stopShare()
    }
  })

  it('浏览器下载与上传：内容一致、重名自动改名', async () => {
    const svc = makeService()
    try {
      const state = await svc.startShare({ paths: [fileA], allowUpload: true, saveDir: receiveDir })
      const base = `http://127.0.0.1:${state.port}`
      // 下载
      const down = await fetch(`${base}/download?i=0&token=${state.token}`)
      expect(down.status).toBe(200)
      expect(await down.text()).toBe('hello lan')
      // 上传两次同名文件
      const upload = (name: string, body: string): Promise<Response> =>
        fetch(`${base}/api/upload?name=${encodeURIComponent(name)}&token=${state.token}`, {
          method: 'PUT',
          body
        })
      expect((await upload('report.txt', 'first')).status).toBe(200)
      expect((await upload('report.txt', 'second')).status).toBe(200)
      expect(readFileSync(join(receiveDir, 'report.txt'), 'utf8')).toBe('first')
      expect(readFileSync(join(receiveDir, 'report (1).txt'), 'utf8')).toBe('second')
      // 收件记录
      const received = svc.shareState().received
      expect(received.length).toBe(2)
      expect(received[0]?.name).toBe('report (1).txt')
      expect(received[0]?.size).toBe('second'.length)
      // 上传文件名带路径段的会被清洗
      expect((await upload('../evil.txt', 'x')).status).toBe(200)
      expect(received[0]?.name).toBe('evil.txt')
    } finally {
      await svc.stopShare()
    }
  })

  it('未开启接收时上传被拒绝；错误令牌上传被拒绝', async () => {
    const svc = makeService()
    try {
      const state = await svc.startShare({ paths: [fileA] })
      const base = `http://127.0.0.1:${state.port}`
      const res = await fetch(`${base}/api/upload?name=x.txt&token=${state.token}`, {
        method: 'PUT',
        body: 'nope'
      })
      expect(res.status).toBe(403)
      const res2 = await fetch(`${base}/api/upload?name=x.txt&token=BAD&from=toolbox`, {
        method: 'PUT',
        body: 'nope'
      })
      expect(res2.status).toBe(403)
    } finally {
      await svc.stopShare()
    }
  })

  it('sendToPeer 直传到另一个实例', async () => {
    const peer = makeService()
    const sender = makeService()
    try {
      const peerState = await peer.startShare({ paths: [fileA], allowUpload: true, saveDir: receiveDir })
      const result = await sender.sendToPeer({
        host: '127.0.0.1',
        port: peerState.port,
        token: peerState.token,
        paths: [nestedFile]
      })
      expect(result.ok).toBe(true)
      expect(result.results).toHaveLength(1)
      expect(result.results[0]?.ok).toBe(true)
      expect(readFileSync(join(receiveDir, 'nested.md'), 'utf8')).toBe('# nested')
      // 错误连接码 → 失败并带原因
      const bad = await sender.sendToPeer({
        host: '127.0.0.1',
        port: peerState.port,
        token: 'BADCODE1',
        paths: [fileA]
      })
      expect(bad.ok).toBe(false)
      expect(bad.results[0]?.ok).toBe(false)
      expect(bad.results[0]?.error).toBeTruthy()
    } finally {
      await peer.stopShare()
    }
  })

  it('discoverPeers 返回数组（发现协议冒烟）', async () => {
    const svc = makeService()
    try {
      await svc.startShare({ paths: [fileA] })
      const peers = await svc.discoverPeers(400)
      expect(Array.isArray(peers)).toBe(true)
    } finally {
      await svc.stopShare()
    }
  })
})
