import { describe, expect, it } from 'vitest'
import { createZip, crc32 } from './zip'

/** 从 zip 字节里解析 store 条目（供测试回读校验） */
function parseStoredEntries(zip: Uint8Array): Array<{ name: string; data: Uint8Array }> {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const decoder = new TextDecoder()
  const entries: Array<{ name: string; data: Uint8Array }> = []
  let pos = 0
  while (pos < zip.length) {
    const sig = dv.getUint32(pos, true)
    if (sig !== 0x04034b50) break
    const nameLen = dv.getUint16(pos + 26, true)
    const extraLen = dv.getUint16(pos + 28, true)
    const size = dv.getUint32(pos + 18, true)
    const crc = dv.getUint32(pos + 14, true)
    const name = decoder.decode(zip.slice(pos + 30, pos + 30 + nameLen))
    const data = zip.slice(pos + 30 + nameLen + extraLen, pos + 30 + nameLen + extraLen + size)
    expect(crc32(data)).toBe(crc)
    entries.push({ name, data })
    pos += 30 + nameLen + extraLen + size
  }
  return entries
}

describe('crc32', () => {
  it('标准校验值', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
    expect(crc32(new Uint8Array(0))).toBe(0)
  })
})

describe('createZip', () => {
  it('打包单条目且回读内容一致', () => {
    const data = new TextEncoder().encode('hello zip')
    const zip = createZip([{ name: 'a.txt', data }])
    const entries = parseStoredEntries(zip)
    expect(entries).toHaveLength(1)
    expect(entries[0]!.name).toBe('a.txt')
    expect(new TextDecoder().decode(entries[0]!.data)).toBe('hello zip')
  })

  it('多条目：PNG 头 + 重名自动加序号（保留扩展名）', () => {
    const pngA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    const pngB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 8, 7])
    const zip = createZip([
      { name: '1-code.png', data: pngA },
      { name: '1-code.png', data: pngB },
      { name: '2-x.png', data: pngA }
    ])
    const entries = parseStoredEntries(zip)
    expect(entries.map((e) => e.name)).toEqual(['1-code.png', '1-code-2.png', '2-x.png'])
    expect(entries[0]!.data[4]).toBe(1)
    expect(entries[1]!.data[4]).toBe(9)
  })

  it('UTF-8 文件名', () => {
    const zip = createZip([{ name: '录屏-测试.png', data: new Uint8Array([1]) }])
    const entries = parseStoredEntries(zip)
    expect(entries[0]!.name).toBe('录屏-测试.png')
  })

  it('空条目与空文件名被过滤；全部为空时输出空 zip 头', () => {
    const zip = createZip([
      { name: '', data: new Uint8Array([1]) },
      { name: 'empty.png', data: new Uint8Array(0) }
    ])
    const entries = parseStoredEntries(zip)
    expect(entries).toHaveLength(0)
  })
})
