// 编译自研 NSIS 安装器。
// 1) 扫描 electron-builder 产出的 win-unpacked，生成逐文件清单（用于真实进度条）
// 2) 定位 electron-builder 缓存的 makensis.exe
// 3) 编译输出到 deploy/release/Qizuo-Toolbox-Setup-<version>-x64.exe
//
// 用法：node scripts/build-installer.mjs

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const desktopDir = join(root, 'apps', 'desktop')
const buildDir = join(desktopDir, 'build')
const installerDir = join(buildDir, 'installer')
const srcDir = join(root, 'deploy', 'release', 'win-unpacked')
const outDir = join(root, 'deploy', 'release')

function fail(message) {
  console.error(`\n[build-installer] ${message}\n`)
  process.exit(1)
}

// ---------- 前置检查 ----------
if (!existsSync(srcDir)) {
  fail(`未找到 ${srcDir}\n先执行：pnpm -F @qizuo/desktop exec electron-builder --win --x64 --dir`)
}

const version = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8')).version
const outFile = join(outDir, `Qizuo-Toolbox-Setup-${version}-x64.exe`)

// ---------- 生成 UI 位图 ----------
const psScript = join(root, 'scripts', 'gen-installer-assets.ps1')
if (existsSync(psScript)) {
  // PowerShell 5 读取无 BOM 的 UTF-8 脚本会把中文解析成乱码，这里强制补 BOM
  const raw = readFileSync(psScript, 'utf8')
  if (!raw.startsWith('\uFEFF')) writeFileSync(psScript, `\uFEFF${raw}`, 'utf8')
  console.log('[build-installer] 生成安装器 UI 位图…')
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript], {
    stdio: 'inherit',
  })
}

// ---------- 扫描待安装文件 ----------
const files = []
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (entry.isFile()) files.push({ rel: relative(srcDir, full), size: statSync(full).size })
  }
}
walk(srcDir)
files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))

if (files.length === 0) fail('win-unpacked 为空')

// 按目录分组，减少 SetOutPath 切换
const byDir = new Map()
for (const { rel, size } of files) {
  const idx = rel.lastIndexOf('\\')
  const dirPart = idx === -1 ? '' : rel.slice(0, idx)
  const namePart = idx === -1 ? rel : rel.slice(idx + 1)
  // 进度按 KB 累加（按文件数会 1% 一跳，很不顺滑）
  const kb = Math.max(1, Math.round(size / 1024))
  if (!byDir.has(dirPart)) byDir.set(dirPart, [])
  byDir.get(dirPart).push({ name: namePart, kb })
}

const totalKb = [...byDir.values()].flat().reduce((sum, f) => sum + f.kb, 0)

let extractCalls = ''
for (const [dirPart, names] of byDir) {
  const dirArg = dirPart === '' ? '""' : `"\\${dirPart}"`
  for (const { name, kb } of names) {
    extractCalls += `  !insertmacro QZ_EXTRACT ${dirArg} "${name}" ${kb}\n`
  }
}

const fileListNsh = `; 由 scripts/build-installer.mjs 自动生成，请勿手工编辑
; 进度总量按 KB 计（${totalKb} KB / ${files.length} 个文件）
!define ProgressTotal ${totalKb}

!macro QZ_EXTRACT DIR FILE KB
  ; 把当前文件名报到状态栏：解压那个 250MB 主 exe 时进度条会停在同一格好几秒，
  ; 没有这行文案会像卡死
  StrCpy $R7 "正在解压 \${FILE}…"
  Call SetStatus
  SetOutPath "$INSTDIR\${DIR}"
  File "/oname=$INSTDIR\${DIR}\\\${FILE}" "\${SRC_DIR}\${DIR}\\\${FILE}"
  IntOp $ProgressCount $ProgressCount + \${KB}
  Call TickProgress
!macroend

!macro QZ_EXTRACT_ALL
${extractCalls}!macroend
`
writeFileSync(join(installerDir, '_filelist.nsh'), fileListNsh, 'utf8')
console.log(`[build-installer] 已生成文件清单：${files.length} 个文件`)

// ---------- 定位 makensis ----------
function findMakensis() {
  const explicit = process.env.NSIS_MAKENSIS
  if (explicit && existsSync(explicit)) return explicit

  const cacheRoot = join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache')
  if (!existsSync(cacheRoot)) return null

  const found = []
  for (const entry of readdirSync(cacheRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('nsis-')) continue
    const versionDir = join(cacheRoot, entry.name)
    for (const sub of readdirSync(versionDir, { withFileTypes: true })) {
      if (!sub.isDirectory()) continue
      const candidate = join(versionDir, sub.name, 'makensis.exe')
      if (existsSync(candidate)) found.push(candidate)
    }
  }
  if (found.length === 0) return null
  // 多个缓存副本时取体积最大的一条（通常是完整解压那份）
  return found.sort((a, b) => statSync(b).size - statSync(a).size)[0]
}

const makensis = findMakensis()
if (!makensis) {
  fail('未找到 makensis.exe。请先执行一次 pnpm dist:win（让 electron-builder 下载 NSIS），或设置环境变量 NSIS_MAKENSIS 指向 makensis.exe')
}

// ---------- 编译 ----------
mkdirSync(outDir, { recursive: true })
console.log(`[build-installer] makensis: ${makensis}`)
console.log(`[build-installer] 源目录: ${srcDir}`)
console.log(`[build-installer] 输出: ${outFile}`)

const args = [
  '-INPUTCHARSET',
  'UTF8',
  `-DSRC_DIR=${srcDir}`,
  `-DOUT_FILE=${outFile}`,
  `-DAPP_VERSION=${version}`,
  join(installerDir, 'custom-setup.nsi'),
]

try {
  execFileSync(makensis, args, { stdio: 'inherit', cwd: installerDir })
} catch {
  fail('makensis 编译失败，请查看上方错误输出')
}

if (!existsSync(outFile)) fail('编译结束但未生成安装包')
const sizeMb = (statSync(outFile).size / 1024 / 1024).toFixed(1)
console.log(`\n[build-installer] 完成：${outFile}（${sizeMb} MB）`)
