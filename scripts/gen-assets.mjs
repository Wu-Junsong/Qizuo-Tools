#!/usr/bin/env node
/**
 * 生成占位资源：托盘图标（PNG/ICO）、应用图标（PNG/ICO）、提示音（WAV）。
 * 纯 Node 实现（zlib 编码 PNG + 手写 ICO 容器 + WAV 头），无第三方依赖。
 * 用法：node scripts/gen-assets.mjs
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const desktop = join(root, 'apps', 'desktop')

// ---------- CRC32 ----------
const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  crcTable[n] = c >>> 0
}
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/** rgba: Uint8Array(w*h*4) -> PNG buffer */
function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1)
  }
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** 以 SDF 画一个圆角方块 + 白色 Q 形圆环，返回 RGBA 像素 */
function drawIcon(size, opts = {}) {
  const { template = false } = opts
  const rgba = new Uint8Array(size * size * 4)
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const half = size * 0.46
  const radius = size * 0.24
  const ringOuter = size * 0.27
  const ringInner = size * 0.19
  const tailW = size * 0.075

  function roundedBoxDistance(x, y) {
    const qx = Math.abs(x - cx) - (half - radius)
    const qy = Math.abs(y - cy) - (half - radius)
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
    const inside = Math.min(Math.max(qx, qy), 0)
    return outside + inside - radius
  }
  function inRing(x, y) {
    const d = Math.hypot(x - cx, y - cy)
    return d <= ringOuter && d >= ringInner
  }
  function inTail(x, y) {
    // 右下角斜线
    const dx = x - (cx + size * 0.1)
    const dy = y - (cy + size * 0.1)
    const t = (dx + dy) / Math.SQRT2
    const n = (dy - dx) / Math.SQRT2
    return t > 0 && t < size * 0.16 && Math.abs(n) < tailW / 2
  }
  const soft = 0.8
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const box = roundedBoxDistance(x + 0.5, y + 0.5)
      const boxAlpha = Math.max(0, Math.min(1, (0.5 - box) / soft + 0.5))
      const glyph = inRing(x + 0.5, y + 0.5) || inTail(x + 0.5, y + 0.5)
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      if (template) {
        // 模板图：黑色字形 + alpha
        if (glyph) {
          r = g = b = 0
          a = 255
        }
      } else {
        // 蓝色底 + 白色字形
        const bg = [10, 132, 255]
        const fg = [255, 255, 255]
        const c = glyph ? fg : bg
        r = c[0]
        g = c[1]
        b = c[2]
        a = Math.round(255 * boxAlpha)
      }
      const i = (y * size + x) * 4
      rgba[i] = r
      rgba[i + 1] = g
      rgba[i + 2] = b
      rgba[i + 3] = a
    }
  }
  return rgba
}

function icoFromPngs(pngs) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  const entries = []
  let offset = 6 + 16 * pngs.length
  for (const { size, png } of pngs) {
    const e = Buffer.alloc(16)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e[2] = 0
    e[3] = 0
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(png.length, 8)
    e.writeUInt32LE(offset, 12)
    entries.push(e)
    offset += png.length
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.png)])
}

function writePng(path, size, rgba) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, encodePng(size, size, rgba))
}

// ---------- 托盘 / 应用图标 ----------
const trayDir = join(desktop, 'resources', 'tray')
writePng(join(trayDir, 'trayTemplate.png'), 16, drawIcon(16, { template: true }))
writePng(join(trayDir, 'trayTemplate@2x.png'), 32, drawIcon(32, { template: true }))
mkdirSync(trayDir, { recursive: true })
const trayIco = icoFromPngs(
  [16, 32].map((size) => ({ size, png: encodePng(size, size, drawIcon(size)) }))
)
writeFileSync(join(trayDir, 'tray.ico'), trayIco)

const buildDir = join(desktop, 'build')
mkdirSync(buildDir, { recursive: true })
writePng(join(buildDir, 'icon.png'), 256, drawIcon(256))
const appIco = icoFromPngs(
  [16, 32, 48, 64, 128, 256].map((size) => ({ size, png: encodePng(size, size, drawIcon(size)) }))
)
writeFileSync(join(buildDir, 'icon.ico'), appIco)

// ---------- 提示音 WAV（0.28s 双音） ----------
function makeNotifyWav() {
  const sampleRate = 22050
  const segments = [
    { freq: 880, dur: 0.11 },
    { freq: 0, dur: 0.03 },
    { freq: 1174.66, dur: 0.12 }
  ]
  const totalSamples = Math.floor(segments.reduce((s, x) => s + x.dur, 0) * sampleRate)
  const data = Buffer.alloc(totalSamples * 2)
  let idx = 0
  for (const seg of segments) {
    const count = Math.floor(seg.dur * sampleRate)
    for (let i = 0; i < count && idx < totalSamples; i++, idx++) {
      let v = 0
      if (seg.freq > 0) {
        const env = Math.min(1, i / (sampleRate * 0.008), (count - i) / (sampleRate * 0.02))
        v = Math.sin((2 * Math.PI * seg.freq * i) / sampleRate) * 0.42 * env
      }
      data.writeInt16LE(Math.round(v * 32767), idx * 2)
    }
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

const soundsDir = join(desktop, 'src', 'renderer', 'src', 'assets', 'sounds')
mkdirSync(soundsDir, { recursive: true })
writeFileSync(join(soundsDir, 'notify.wav'), makeNotifyWav())

console.log('generated: tray icons, app icons, notify.wav')
