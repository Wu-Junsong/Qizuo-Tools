#!/usr/bin/env node
/** 清理构建产物（仅限受控目录，不触碰源码与用户数据）。 */
import { existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const targets = [
  'apps/desktop/out',
  'apps/desktop/coverage',
  'apps/web/dist',
  'deploy/release',
  'coverage'
]
for (const target of targets) {
  const full = join(root, target)
  if (existsSync(full)) {
    rmSync(full, { recursive: true, force: true })
    console.log(`removed ${target}`)
  }
}
