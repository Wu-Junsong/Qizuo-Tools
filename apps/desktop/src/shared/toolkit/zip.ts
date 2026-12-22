/**
 * 极简 ZIP 打包器（仅 store 模式，不压缩）。
 *
 * 用途：把批量生成的 PNG 等已压缩数据打成一个 zip——PNG 本身已是压缩格式，
 * store 模式零损耗且实现简单（Local Header + Central Directory + EOCD，纯 DataView 拼装）。
 * 文件名按 UTF-8 编码并置 General Purpose Flag 第 11 位（0x0800）声明 UTF-8。
 */

/** CRC-32（IEEE 802.3，多项式 0xEDB88320），查表法 */
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  return c >>> 0
})

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export interface ZipEntry {
  /** zip 内的文件名（UTF-8） */
  name: string
  /** 文件内容（已压缩格式数据建议用 store 模式直存） */
  data: Uint8Array
}

/** 有效的 zip 条目：过滤空文件名并给重名追加序号（保持顺序） */
function normalizeEntries(entries: ZipEntry[]): ZipEntry[] {
  const seen = new Map<string, number>()
  const out: ZipEntry[] = []
  for (const e of entries) {
    const name = e.name.trim()
    if (!name || !e.data.length) continue
    const n = seen.get(name) ?? 0
    seen.set(name, n + 1)
    out.push({
      name: n === 0 ? name : name.replace(/(\.[^./]+)?$/, `-${n + 1}$1`),
      data: e.data
    })
  }
  return out
}

/** MS-DOS 时间/日期（本地时间含义，这里用当前 UTC 字段近似即可——只影响资源管理器显示） */
function dosDateTime(now: Date): { time: number; date: number } {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (Math.floor(now.getSeconds() / 2) & 0x1f)
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  return { time: time & 0xffff, date: date & 0xffff }
}

/**
 * 打包 zip（store 模式）。返回完整 zip 字节。
 * 条目顺序即文件顺序；重名自动加 `-2`/`-3` 后缀（保留扩展名）。
 */
export function createZip(entries: ZipEntry[], now = new Date()): Uint8Array {
  const list = normalizeEntries(entries)
  const { time, date } = dosDateTime(now)
  const encoder = new TextEncoder()

  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0

  for (const entry of list) {
    const nameBytes = encoder.encode(entry.name)
    const crc = crc32(entry.data)
    const size = entry.data.length

    const local = new Uint8Array(30 + nameBytes.length + size)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true) // local file header signature
    lv.setUint16(4, 20, true) // version needed
    lv.setUint16(6, 0x0800, true) // flags: UTF-8 文件名
    lv.setUint16(8, 0, true) // method: store
    lv.setUint16(10, time, true)
    lv.setUint16(12, date, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true) // compressed size
    lv.setUint32(22, size, true) // uncompressed size
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true) // extra len
    local.set(nameBytes, 30)
    local.set(entry.data, 30 + nameBytes.length)
    locals.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true) // central directory signature
    cv.setUint16(4, 20, true) // version made by
    cv.setUint16(6, 20, true) // version needed
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, time, true)
    cv.setUint16(14, date, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true) // extra len
    cv.setUint16(32, 0, true) // comment len
    cv.setUint16(34, 0, true) // disk number
    cv.setUint16(36, 0, true) // internal attrs
    cv.setUint32(38, 0, true) // external attrs
    cv.setUint32(42, offset, true) // local header offset
    central.set(nameBytes, 46)
    centrals.push(central)

    offset += local.length
  }

  const centralSize = centrals.reduce((sum, c) => sum + c.length, 0)
  const total = offset + centralSize + 22
  const zip = new Uint8Array(total)
  let pos = 0
  for (const chunk of locals) {
    zip.set(chunk, pos)
    pos += chunk.length
  }
  for (const chunk of centrals) {
    zip.set(chunk, pos)
    pos += chunk.length
  }
  const eocd = new DataView(zip.buffer, pos, 22)
  eocd.setUint32(0, 0x06054b50, true) // EOCD signature
  eocd.setUint16(4, 0, true)
  eocd.setUint16(6, 0, true)
  eocd.setUint16(8, list.length, true)
  eocd.setUint16(10, list.length, true)
  eocd.setUint32(12, centralSize, true)
  eocd.setUint32(16, offset, true)
  eocd.setUint16(20, 0, true)
  return zip
}
