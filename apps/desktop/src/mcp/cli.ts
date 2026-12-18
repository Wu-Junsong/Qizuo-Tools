/**
 * Qizuo 工具箱 · MCP stdio 服务入口。
 *
 * 用法：
 *   node cli.mjs                # 以 MCP stdio 服务运行（默认）
 *   node cli.mjs --list-tools   # 打印已注册的 MCP 工具（诊断用，一次性输出）
 *   node cli.mjs --data-dir=... # 指定数据目录（默认按脚本位置推断）
 *
 * 重要：stdio 传输要求 stdout 只能输出协议消息，所有日志一律走 stderr。
 *
 * 工具清单是**动态**的：stdio 服务是长驻进程，用户在「工具管理」页停用插件后，
 * 下一次 tools/list / tools/call 就会重新读取数据库并重建注册表，
 * 被停用插件的工具立即下线（调用也会被拒绝）。
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from './server'
import type { McpToolDefinition } from './server'
import { startStdioServer } from './stdio'
import { DynamicMcpRegistry } from './dynamic-registry'
import { BUILTIN_MCP_HANDLER_NAMES, builtinMcpHandler } from './builtin/handlers'
import { resolveCliDataDir } from './data-dir'
import { openMcpPluginDb } from '../main/db/mcp-plugin-db'
import { MCP_METHODS } from './protocol'
import type { McpLogger } from './tool-registry'

const SERVER_NAME = 'qizuo-toolbox'

/** 后台轮询间隔（毫秒）：用于发现插件启停并推送清单变更通知 */
const POLL_INTERVAL_MS = 2000

function logToStderr(level: 'info' | 'warn' | 'error', detail: string): void {
  process.stderr.write(`[qizuo-mcp] ${level}: ${detail}\n`)
}

const logger: McpLogger = {
  info: (detail) => logToStderr('info', detail),
  warn: (detail) => logToStderr('warn', detail),
  error: (detail) => logToStderr('error', detail)
}

/** 读取应用版本（读不到就用默认值） */
function readVersion(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    join(dirname(dirname(dirname(here))), 'package.json'),
    join(dirname(dirname(here)), 'package.json')
  ]
  for (const path of candidates) {
    try {
      if (!existsSync(path)) continue
      const raw = JSON.parse(readFileSync(path, 'utf8')) as { version?: string }
      if (typeof raw.version === 'string') return raw.version
    } catch {
      // 忽略
    }
  }
  return '0.1.0'
}

/** 内置插件 → 全部内置工具实现（按 manifest 声明的名字取用） */
function builtinHandlerMap(): Record<string, McpToolDefinition['handler']> {
  const map: Record<string, McpToolDefinition['handler']> = {}
  // 工具清单来自实现本身，新增内置 MCP 工具时无需再改这里
  for (const name of BUILTIN_MCP_HANDLER_NAMES) {
    const handler = builtinMcpHandler(name)
    if (handler) map[name] = handler as McpToolDefinition['handler']
  }
  return map
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const dataDir = resolveCliDataDir({ argv })

  if (argv.includes('--version') || argv.includes('-v')) {
    process.stdout.write(`${SERVER_NAME} ${readVersion()}\n`)
    return
  }

  const opened = openMcpPluginDb(dataDir)
  const handlers = builtinHandlerMap()

  const registry = new DynamicMcpRegistry({
    dataDir,
    db: opened?.db ?? null,
    builtinHandlers: handlers,
    logger,
    onChanged: (count) => logToStderr('info', `已注册 ${count} 个 MCP 工具（数据目录：${dataDir}）`)
  })

  /**
   * 重新读取插件状态并重建工具注册表。
   * 每次 tools/list 与 tools/call 之前调用，使「插件启停」立即生效。
   */
  async function refreshRegistry(): Promise<void> {
    await registry.sync()
    // 清单没变时 replaceTools 内部会短路，不会重复触发变更通知
    server.replaceTools(registry.list())
  }

  const server = new McpServer({
    name: SERVER_NAME,
    version: readVersion(),
    onToolCall: (name) => logToStderr('info', `调用工具 ${name}`),
    onError: (scope, err) =>
      logToStderr('error', `${scope}: ${err instanceof Error ? err.message : String(err)}`),
    refreshTools: refreshRegistry
  })

  await refreshRegistry()

  if (argv.includes('--list-tools')) {
    process.stdout.write(`${JSON.stringify(server.listTools(), null, 2)}\n`)
    return
  }

  const handle = startStdioServer({
    server,
    onError: (err) => logToStderr('error', err instanceof Error ? err.message : String(err))
  })

  /**
   * 后台轮询：主动发现「插件启停 / 插件更新」并给客户端推送清单变更通知。
   *
   * 为什么需要轮询：服务端只有在收到客户端请求时才知道状态变了，
   * 而缓存了工具清单的客户端可能很久都不会再发 tools/list。
   * 轮询让 `capabilities.tools.listChanged: true` 名副其实。
   */
  const pollTimer = setInterval(() => {
    void (async () => {
      try {
        await registry.sync()
        const changed = server.replaceTools(registry.list())
        if (changed) {
          logToStderr('info', 'MCP 工具清单已变化，通知客户端')
          await handle.notify(MCP_METHODS.TOOLS_LIST_CHANGED)
        }
      } catch (err) {
        logToStderr('warn', `轮询工具清单失败：${err instanceof Error ? err.message : String(err)}`)
      }
    })()
  }, POLL_INTERVAL_MS)
  // 轮询不应阻止进程退出
  pollTimer.unref?.()

  const shutdown = (): void => {
    clearInterval(pollTimer)
    handle.close()
    try {
      opened?.close()
    } catch {
      // 忽略
    }
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  // stdin 关闭（客户端断开）时退出
  process.stdin.on('close', shutdown)
}

main().catch((err: unknown) => {
  logToStderr('error', err instanceof Error ? err.message : String(err))
  process.exit(1)
})
