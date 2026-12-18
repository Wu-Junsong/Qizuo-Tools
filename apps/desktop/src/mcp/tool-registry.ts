/**
 * 插件 MCP 工具加载：把「声明支持 MCP 的插件」变成可被外部客户端调用的工具。
 *
 * 两种来源：
 * - **内置插件**：工具实现由宿主提供（`src/mcp/builtin/handlers.ts`），manifest 只负责声明；
 * - **本地插件**：插件目录内放一个 `mcp.mjs`，导出 `tools` 或 `createTools(ctx)`。
 *
 * manifest 是唯一真源——只有 manifest 里声明过的工具才会被注册，
 * 插件代码里多导出的工具一律忽略（避免插件私自扩大暴露面）。
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { McpDecl } from '@qizuo/plugin-sdk'
import type { McpToolHandler, McpToolDefinition } from './server'

/** 插件在 MCP 侧可用的存储接口（与 ToolContext.storage 同语义） */
export interface McpPluginStorage {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
  keys(): Promise<string[]>
}

/** 插件在 MCP 侧拿到的上下文 */
export interface McpPluginContext {
  pluginId: string
  storage: McpPluginStorage
  logger: {
    info(...args: unknown[]): void
    warn(...args: unknown[]): void
    error(...args: unknown[]): void
  }
}

export type McpPluginToolsFactory = (ctx: McpPluginContext) => Record<string, McpToolHandler>

/**
 * 本地插件 mcp.mjs 的模块形状。
 *
 * 处理器签名：`(args, ctx) => ...`
 * - `args`：MCP 客户端传来的入参（已按 manifest 的 inputSchema 校验过的原始对象）
 * - `ctx`：宿主注入的上下文（pluginId / storage / logger）；宿主内置工具不需要它
 */
export interface McpPluginToolsModule {
  tools?: Record<string, McpToolHandler>
  createTools?: McpPluginToolsFactory
}

export interface McpLogger {
  info(detail: string): void
  warn(detail: string): void
  error(detail: string): void
}

export interface McpPluginEntry {
  pluginId: string
  pluginName: string
  /** manifest 中的 mcp 声明；缺省或 enabled=false 表示不参与 MCP */
  mcp?: McpDecl
  /** 内置插件的实现（按工具名索引） */
  builtinHandlers?: Record<string, McpToolHandler>
  /** 本地插件安装目录（内置插件为 null） */
  installDir?: string | null
}

export interface LoadMcpToolsOptions {
  plugins: McpPluginEntry[]
  /** 本地插件的上下文工厂（不提供则只给 logger） */
  createContext?: (pluginId: string) => McpPluginContext
  logger?: McpLogger
  /**
   * 动态导入插件 ESM 入口的实现。
   * 默认用 new Function 构造的 import()（绕开打包器静态分析）；
   * 测试环境可注入自己的实现来覆盖本地插件链路。
   */
  importModule?: McpModuleImporter
}

export interface LoadMcpToolsResult {
  tools: McpToolDefinition[]
  warnings: string[]
}

/**
 * 运行时动态 import：绕开打包器对 import() 的静态分析，
 * 保证 Electron 主进程（CJS 产物）与 CLI 都能加载插件目录里的 ESM 文件。
 */
const runtimeImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<Record<string, unknown>>

/** 动态导入插件 ESM 入口的函数签名 */
export type McpModuleImporter = (specifier: string) => Promise<Record<string, unknown>>

/** 本地插件的 MCP 入口文件名（优先 .mjs，其次 .js） */
const MCP_ENTRY_NAMES = ['mcp.mjs', 'mcp.js'] as const

/** 读取本地插件的 MCP 入口路径；不存在返回 null */
export function findMcpEntry(installDir: string): string | null {
  for (const name of MCP_ENTRY_NAMES) {
    const candidate = join(installDir, name)
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // 忽略
    }
  }
  return null
}

/** 加载单个插件的 MCP 工具实现（本地插件需动态 import；内置插件直接取传入的实现） */
async function loadHandlers(
  entry: McpPluginEntry,
  options: LoadMcpToolsOptions
): Promise<{ handlers: Record<string, McpToolHandler>; warnings: string[] }> {
  const warnings: string[] = []
  if (entry.builtinHandlers) {
    return { handlers: entry.builtinHandlers, warnings }
  }
  if (!entry.installDir) {
    return { handlers: {}, warnings }
  }
  const entryPath = findMcpEntry(entry.installDir)
  if (!entryPath) {
    warnings.push(`插件「${entry.pluginName}」声明支持 MCP，但缺少 mcp.mjs 入口`)
    return { handlers: {}, warnings }
  }
  let mod: McpPluginToolsModule
  try {
    const importer = options.importModule ?? runtimeImport
    // 加时间戳绕过 ESM 模块缓存，保证插件实现更新后能加载到新代码。
    // （调用方需保证「实现变了」能触发重新调用本函数：主进程靠 refresh()，
    //   CLI 侧靠工具清单指纹里包含 mcp.mjs 的修改时间。）
    const url = `${pathToFileURL(entryPath).href}?t=${Date.now()}`
    mod = (await importer(url)) as McpPluginToolsModule
  } catch (err) {
    warnings.push(
      `插件「${entry.pluginName}」的 MCP 入口加载失败：${err instanceof Error ? err.message : String(err)}`
    )
    return { handlers: {}, warnings }
  }

  const raw = mod.tools ?? mod.createTools
  if (!raw) {
    warnings.push(`插件「${entry.pluginName}」的 mcp.mjs 未导出 tools 或 createTools`)
    return { handlers: {}, warnings }
  }
  try {
    if (typeof raw === 'function') {
      const ctx = resolvePluginContext(entry.pluginId, options)
      const produced = (raw as McpPluginToolsFactory)(ctx)
      return { handlers: produced ?? {}, warnings }
    }
    return { handlers: raw as Record<string, McpToolHandler>, warnings }
  } catch (err) {
    warnings.push(
      `插件「${entry.pluginName}」创建 MCP 工具失败：${err instanceof Error ? err.message : String(err)}`
    )
    return { handlers: {}, warnings }
  }
}

function fallbackContext(pluginId: string, options: LoadMcpToolsOptions): McpPluginContext {
  return {
    pluginId,
    storage: {
      async get() {
        return undefined
      },
      async set() {
        // 无存储实现时静默忽略
      },
      async remove() {
        // 无存储实现时静默忽略
      },
      async keys() {
        return []
      }
    },
    logger: {
      info: (...args) => options.logger?.info(`[${pluginId}] ${args.join(' ')}`),
      warn: (...args) => options.logger?.warn(`[${pluginId}] ${args.join(' ')}`),
      error: (...args) => options.logger?.error(`[${pluginId}] ${args.join(' ')}`)
    }
  }
}

/** 取插件在 MCP 侧的上下文（优先宿主注入，其次降级实现） */
export function resolvePluginContext(
  pluginId: string,
  options: LoadMcpToolsOptions
): McpPluginContext {
  return options.createContext?.(pluginId) ?? fallbackContext(pluginId, options)
}

/**
 * 批量加载所有声明支持 MCP 的插件的工具。
 * 返回的工具已按「manifest 声明」过滤，可直接注册进 McpServer。
 */
export async function loadMcpTools(options: LoadMcpToolsOptions): Promise<LoadMcpToolsResult> {
  const tools: McpToolDefinition[] = []
  const warnings: string[] = []
  const used = new Set<string>()

  for (const entry of options.plugins) {
    const decl = entry.mcp
    if (!decl || decl.enabled !== true) continue
    const declared = decl.tools ?? []
    if (declared.length === 0) {
      warnings.push(`插件「${entry.pluginName}」声明支持 MCP，但未声明任何工具`)
      continue
    }
    const { handlers, warnings: loadWarnings } = await loadHandlers(entry, options)
    warnings.push(...loadWarnings)

    // 本地插件的处理器签名是 (args, ctx)：这里把上下文注入进去
    const ctx = entry.installDir ? resolvePluginContext(entry.pluginId, options) : undefined

    for (const tool of declared) {
      if (used.has(tool.name)) {
        warnings.push(`MCP 工具名冲突：${tool.name}（插件「${entry.pluginName}」已跳过）`)
        continue
      }
      const handler = handlers[tool.name]
      if (typeof handler !== 'function') {
        warnings.push(`插件「${entry.pluginName}」未实现 MCP 工具 ${tool.name}`)
        continue
      }
      used.add(tool.name)
      tools.push({
        name: tool.name,
        description: tool.description,
        ...(tool.inputSchema ? { inputSchema: tool.inputSchema as Record<string, unknown> } : {}),
        handler: ctx
          ? (args: Record<string, unknown>) => handler(args, ctx)
          : (args: Record<string, unknown>) => handler(args),
        pluginId: entry.pluginId
      })
    }
  }

  return { tools, warnings }
}
