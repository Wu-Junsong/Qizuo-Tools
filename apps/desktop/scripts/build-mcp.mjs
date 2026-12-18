#!/usr/bin/env node
/**
 * 构建 MCP stdio CLI（纯 Node ESM 产物）。
 *
 * 为什么不走 electron-vite：CLI 必须能在没有 Electron 运行时的情况下用普通 node 启动，
 * 因此这里用 esbuild 单独打一个自包含的 bundle（含 plugin-sdk 与共享纯逻辑）。
 */
import { build } from 'esbuild'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFileSync, chmodSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = resolve(here, '..')
const repoRoot = resolve(desktopRoot, '..', '..')

const result = await build({
  entryPoints: [join(desktopRoot, 'src/mcp/cli.ts')],
  outfile: join(desktopRoot, 'out/mcp/cli.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  minify: false,
  banner: { js: '#!/usr/bin/env node' },
  alias: {
    '@qizuo/plugin-sdk': join(repoRoot, 'packages/plugin-sdk/src/index.ts'),
    '@sdk': join(repoRoot, 'packages/plugin-sdk/src/index.ts'),
    '@shared': join(desktopRoot, 'src/shared')
  },
  external: ['node:sqlite', 'electron'],
  logLevel: 'info'
})

if (result.errors.length > 0) {
  process.exit(1)
}

// 便捷启动器：MCP 客户端配置里直接指向它即可（无需手写 node 命令）
const outDir = join(desktopRoot, 'out', 'mcp')
const cmd = ['@echo off', 'rem Qizuo 工具箱 · MCP stdio 启动器', 'node "%~dp0cli.mjs" %*', ''].join('\r\n')
writeFileSync(join(outDir, 'qizuo-mcp.cmd'), cmd, 'utf8')

const sh = [
  '#!/bin/sh',
  '# Qizuo 工具箱 · MCP stdio 启动器',
  'exec node "$(dirname "$0")/cli.mjs" "$@"',
  ''
].join('\n')
const shPath = join(outDir, 'qizuo-mcp.sh')
writeFileSync(shPath, sh, 'utf8')
try {
  chmodSync(shPath, 0o755)
} catch {
  // Windows 上没有可执行位，忽略
}
console.log('已生成启动器：qizuo-mcp.cmd / qizuo-mcp.sh')
