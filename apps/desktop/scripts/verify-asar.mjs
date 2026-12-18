import { readFileSync } from 'node:fs'

const asarPath = process.argv[2]
const buf = readFileSync(asarPath)

// asar header 布局：4B pickle 大小 | 4B | 4B | 4B headerString 大小 | JSON 字符串
const pickleSize = buf.readUInt32LE(0)
const headerSize = buf.readUInt32LE(12)
const header = JSON.parse(buf.subarray(16, 16 + headerSize).toString('utf8'))
const contentBase = 8 + pickleSize

const files = []
function walk(node, prefix) {
  for (const [name, entry] of Object.entries(node.files ?? {})) {
    const path = prefix ? `${prefix}/${name}` : name
    if (entry.files) walk(entry, path)
    else files.push({ path, size: entry.size, offset: entry.offset })
  }
}
walk(header, '')

const getContent = (f) => {
  const start = contentBase + Number(f.offset)
  return buf.subarray(start, start + f.size).toString('utf8')
}

console.log(`asar 文件总数：${files.length}`)

// ---- 1. 路径检查：渲染层 chunk ----
const pluginChunks = ['url-codec', 'cron-builder', 'code-scanner', 'batch-rename', 'zip-tool', 'file-search', 'md-preview']
const assets = files.filter((f) => f.path.includes('renderer/assets/'))
console.log('\n渲染层 chunk：')
let pathPass = 0
for (const p of pluginChunks) {
  const hit = assets.find((a) => new RegExp(`/${p}-[^/]*\\.js$`).test(a.path))
  if (hit) pathPass++
  console.log(`  ${hit ? '✅' : '❌'} ${p}${hit ? ' → ' + hit.path.split('/').pop() + ' (' + hit.size + ' B)' : ''}`)
}

// ---- 2. 内容检查：关键实现是否进包 ----
const jsFiles = files.filter((f) => f.path.endsWith('.js') || f.path.endsWith('.mjs'))
const contents = jsFiles.map((f) => ({ path: f.path, text: getContent(f) }))
const search = (needle) => contents.filter((c) => c.text.includes(needle))

const contentChecks = [
  ['SENSITIVE_METHOD_EXEMPTIONS 权限豁免表', 'SENSITIVE_METHOD_EXEMPTIONS'],
  ['PathGrantRegistry 路径授权登记', 'PathGrantRegistry'],
  ['ALLOWED_EXTERNAL_TOOLS 外部程序白名单', 'ALLOWED_EXTERNAL_TOOLS'],
  ['localHttp 能力', 'localHttp'],
  ['manifest layout 字段', 'layout'],
  ['MCP 工具 qizuo-url-encode', 'qizuo-url-encode'],
  ['MCP 工具 qizuo-cron-describe', 'qizuo-cron-describe'],
  ['自研 Cron 解析器', 'parseCronExpression'],
  ['批量重命名规则', 'previewRename'],
  ['7z 命令拼装', 'buildCompressCommand'],
  ['Everything 输出解析', 'parseEsOutput'],
  ['ZXing 识别解码', 'MultiFormatReader']
]

console.log('\n关键实现：')
let contentPass = 0
for (const [label, needle] of contentChecks) {
  const hits = search(needle)
  if (hits.length) contentPass++
  console.log(`  ${hits.length ? '✅' : '❌'} ${label}（命中 ${hits.length} 个文件）`)
}

const total = pathPass + contentPass
const all = pathPass + pluginChunks.length + contentPass
console.log(`\n结果：${total}/${all} 项通过（路径 ${pathPass}/${pluginChunks.length}，内容 ${contentPass}/${contentChecks.length}）`)
if (total !== all) process.exitCode = 1
