/** 解析 PE 文件的导出表，列出导出的符号名（用于评估 7z.dll / Everything.dll 的可绑定程度） */
import { readFileSync } from 'node:fs'

const buf = readFileSync(process.argv[2])
const peOff = buf.readUInt32LE(0x3c)
if (buf.subarray(peOff, peOff + 4).toString('ascii') !== 'PE\0\0') throw new Error('不是 PE 文件')

const coffOff = peOff + 4
const numSections = buf.readUInt16LE(coffOff + 2)
const optSize = buf.readUInt16LE(coffOff + 16)
const optOff = coffOff + 20
const magic = buf.readUInt16LE(optOff)
const pe32Plus = magic === 0x20b

const sections = []
const secOff = optOff + optSize
for (let i = 0; i < numSections; i++) {
  const o = secOff + i * 40
  const name = buf.subarray(o, o + 8).toString('ascii').replace(/\0+$/, '')
  const virtualSize = buf.readUInt32LE(o + 8)
  const virtualAddr = buf.readUInt32LE(o + 12)
  const rawSize = buf.readUInt32LE(o + 16)
  const rawPtr = buf.readUInt32LE(o + 20)
  sections.push({ name, virtualAddr, virtualSize, rawSize, rawPtr })
}

const rvaToOffset = (rva) => {
  for (const s of sections) {
    if (rva >= s.virtualAddr && rva < s.virtualAddr + Math.max(s.virtualSize, s.rawSize)) {
      return s.rawPtr + (rva - s.virtualAddr)
    }
  }
  return null
}

const exportDirRva = pe32Plus ? buf.readUInt32LE(optOff + 112) : buf.readUInt32LE(optOff + 96)
if (!exportDirRva) throw new Error('无导出表')
const expOff = rvaToOffset(exportDirRva)
if (expOff === null) throw new Error('导出表 RVA 无法映射')

const numNames = buf.readUInt32LE(expOff + 24)
const funcRva = buf.readUInt32LE(expOff + 28)
const namesRva = buf.readUInt32LE(expOff + 32)
const ordinalsRva = buf.readUInt32LE(expOff + 36)

const funcOff = rvaToOffset(funcRva)
const namesOff = rvaToOffset(namesRva)
const ordOff = rvaToOffset(ordinalsRva)

const names = []
for (let i = 0; i < numNames; i++) {
  const nameRva = buf.readUInt32LE(namesOff + i * 4)
  const nameOff = rvaToOffset(nameRva)
  if (nameOff === null) continue
  let end = nameOff
  while (buf[end] !== 0) end++
  const name = buf.subarray(nameOff, end).toString('ascii')
  const ordinal = buf.readUInt16LE(ordOff + i * 2)
  const fnRva = buf.readUInt32LE(funcOff + ordinal * 4)
  names.push({ name, ordinal, rva: fnRva })
}

// 只显示 C 风格（未修饰）符号名
const plain = names.filter((n) => !n.name.includes('@@'))
console.log(`导出符号总数：${names.length}（其中 C 风格 ${plain.length}）`)
console.log('\nC 风格导出：')
for (const n of plain) console.log(`  ${n.name}`)
if (plain.length === 0) {
  console.log('\n全部导出：')
  for (const n of names.slice(0, 60)) console.log(`  ${n.name}`)
}
