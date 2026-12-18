#!/usr/bin/env node
/**
 * 工程边界检查（5 条，对应 docs/02 §19 红线）：
 *  1. node:sqlite 只允许出现在 main/db/** 与 main/repositories/**
 *  2. renderer / preload 不得出现 node:sqlite
 *  3. renderer 不得出现 from 'electron' / require('fs') / from 'node:*'
 *  4. 组件、视图、布局、搜索浮层不得硬编码 hex 色值（tokens.css 白名单）
 *  5. electron.vite.config.ts 的 preload 段不得输出 ESM（format: 'es'）
 * 纯 Node、无第三方依赖。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, sep } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const desktopSrc = join(root, 'apps', 'desktop', 'src')
const sdkSrc = join(root, 'packages', 'plugin-sdk', 'src')
const errors = []

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'out' || entry === 'dist') continue
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx|js|mjs|vue)$/.test(entry)) out.push(full)
  }
  return out
}

const toRel = (file) => relative(root, file).split(sep).join('/')
const files = [...walk(desktopSrc), ...walk(sdkSrc)]
const sqliteFiles = files.filter((f) => /node:sqlite/.test(readFileSync(f, 'utf8')))

// 1) node:sqlite 只能在 main/db/** 与 main/repositories/**
for (const file of sqliteFiles) {
  const rel = toRel(file)
  const allowed =
    /^apps\/desktop\/src\/main\/(db|repositories)\//.test(rel) ||
    /^packages\/plugin-sdk\//.test(rel)
  if (!allowed) errors.push(`[1] node:sqlite 禁止出现在 ${rel}（仅允许 main/db/** 与 main/repositories/**）`)
}

// 2) renderer / preload 不得出现 node:sqlite
for (const file of sqliteFiles) {
  const rel = toRel(file)
  if (/^apps\/desktop\/src\/(renderer|preload)\//.test(rel)) {
    errors.push(`[2] renderer/preload 不得引用 node:sqlite：${rel}`)
  }
}

// 3) renderer 不得出现 electron / node:* / require('fs')
for (const file of files.filter((f) => toRel(f).includes('/renderer/src/'))) {
  const rel = toRel(file)
  const text = readFileSync(file, 'utf8')
  if (/from\s+['"]electron['"]/.test(text) || /require\(\s*['"]electron['"]\s*\)/.test(text)) {
    errors.push(`[3] renderer 不得引用 electron：${rel}`)
  }
  if (/from\s+['"]node:/.test(text) || /require\(\s*['"]node:/.test(text)) {
    errors.push(`[3] renderer 不得引用 node:* 模块：${rel}`)
  }
  if (/require\(\s*['"]fs['"]\s*\)/.test(text)) {
    errors.push(`[3] renderer 不得 require('fs')：${rel}`)
  }
}

// 4) 组件 / 视图 / 布局 / 搜索浮层不得硬编码 hex 色值
const colorScope = [
  'apps/desktop/src/renderer/src/components/',
  'apps/desktop/src/renderer/src/views/',
  'apps/desktop/src/renderer/src/layouts/',
  'apps/desktop/src/renderer/src/search/'
]
for (const file of files) {
  const rel = toRel(file)
  const inScope = colorScope.some((p) => rel.startsWith(p)) || rel === 'apps/desktop/src/renderer/src/App.vue'
  if (!inScope) continue
  const text = readFileSync(file, 'utf8')
  const hit = text.match(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/)
  if (hit) errors.push(`[4] 禁止硬编码颜色 ${hit[0]}（请使用 --qz-* token）：${rel}`)
}

// 5) preload 段不得输出 ESM
const viteConfig = join(root, 'apps', 'desktop', 'electron.vite.config.ts')
if (existsSync(viteConfig)) {
  const lines = readFileSync(viteConfig, 'utf8').split(/\r?\n/)
  const start = lines.findIndex((line) => /^\s{2}preload\s*:/.test(line))
  if (start >= 0) {
    const block = []
    for (let i = start + 1; i < lines.length; i++) {
      if (/^\s{2}(main|renderer|preload)\s*:/.test(lines[i])) break
      block.push(lines[i])
    }
    if (/format\s*:\s*['"]es['"]/.test(block.join('\n'))) {
      errors.push('[5] preload 段不得输出 ESM（sandbox:true 下应为 CJS）')
    }
  }
}

if (errors.length > 0) {
  console.error(`边界检查失败（${errors.length} 项）：`)
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}
console.log(`边界检查通过（扫描 ${files.length} 个源文件）`)
