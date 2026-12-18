/**
 * 内置插件的 MCP 工具实现（与 `src/shared/mcp/builtin-tools.ts` 的元数据按名对应）。
 *
 * 纯逻辑直接复用共享层，渲染层与 MCP 走同一份代码，不存在两套实现漂移。
 */

import {
  aesDecrypt,
  aesEncrypt,
  base64ToBytes,
  bytesToBase64,
  digest,
  rsaDecrypt,
  rsaEncrypt,
  type DigestAlgo
} from '@shared/toolkit/crypto'
import {
  contrastColor,
  formatHsl,
  formatRgb,
  hexToRgb,
  normalizeHex,
  rgbToHsl
} from '@shared/toolkit/color'
import { decodeUrlText, encodeUrlText, parseUrl, type UrlEncodeMode } from '@shared/toolkit/url'
import {
  buildCronExpression,
  describeCron,
  nextRuns,
  validateCron,
  type CronFrequency
} from '@shared/toolkit/cron'
import { BUILTIN_MCP_TOOL_META } from '@shared/mcp/builtin-tools'
import type { McpToolHandler } from '../server'

function readString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  throw new Error(`缺少参数 ${key}`)
}

function readOptionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

function readUrlMode(args: Record<string, unknown>): UrlEncodeMode {
  const mode = (readOptionalString(args, 'mode') ?? 'component').toLowerCase()
  return mode === 'uri' ? 'uri' : 'component'
}

const HANDLERS: Record<string, McpToolHandler> = {
  'qizuo-aes-encrypt': async (args) => {
    const cipher = await aesEncrypt(readString(args, 'text'), readString(args, 'password'), 256)
    return `加密完成（Base64 密文）：\n${cipher}`
  },
  'qizuo-aes-decrypt': async (args) => {
    const plain = await aesDecrypt(readString(args, 'payload'), readString(args, 'password'))
    return `解密完成：\n${plain}`
  },
  'qizuo-hash': async (args) => {
    const algo = (readOptionalString(args, 'algorithm') ?? 'SHA-256').toUpperCase() as DigestAlgo
    if (!['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'].includes(algo)) {
      throw new Error(`不支持的摘要算法：${algo}`)
    }
    const hex = await digest(readString(args, 'text'), algo)
    return `${algo} 摘要：\n${hex}`
  },
  'qizuo-base64': (args) => {
    const mode = (readOptionalString(args, 'mode') ?? 'encode').toLowerCase()
    const text = readString(args, 'text')
    if (mode === 'decode') {
      return `Base64 解码：\n${new TextDecoder().decode(base64ToBytes(text))}`
    }
    return `Base64 编码：\n${bytesToBase64(new TextEncoder().encode(text))}`
  },
  'qizuo-rsa-encrypt': async (args) => {
    const cipher = await rsaEncrypt(readString(args, 'text'), readString(args, 'publicKey'))
    return `RSA 加密完成（Base64 密文）：\n${cipher}`
  },
  'qizuo-rsa-decrypt': async (args) => {
    const plain = await rsaDecrypt(readString(args, 'payload'), readString(args, 'privateKey'))
    return `RSA 解密完成：\n${plain}`
  },
  'qizuo-color-convert': (args) => {
    const hex = normalizeHex(readString(args, 'hex'))
    if (!hex) throw new Error('HEX 颜色格式不正确（应形如 #4F8BFF）')
    const rgb = hexToRgb(hex)
    if (!rgb) throw new Error('HEX 颜色解析失败')
    const lines = [
      `HEX：${hex}`,
      `RGB：${formatRgb(rgb)}`,
      `HSL：${formatHsl(rgbToHsl(rgb))}`,
      `建议前景色：${contrastColor(hex)}`
    ]
    return lines.join('\n')
  },
  'qizuo-url-encode': (args) => {
    const mode = readUrlMode(args)
    return `URL 编码（${mode}）：\n${encodeUrlText(readString(args, 'text'), mode)}`
  },
  'qizuo-url-decode': (args) => {
    const mode = readUrlMode(args)
    const r = decodeUrlText(readString(args, 'text'), mode)
    const head = r.error ? `URL 解码（部分成功，${r.error}）：\n` : 'URL 解码：\n'
    return `${head}${r.text}`
  },
  'qizuo-url-parse': (args) => {
    const r = parseUrl(readString(args, 'url'))
    if (!r.valid) throw new Error(r.error || 'URL 解析失败')
    const lines = [
      `协议：${r.protocol}`,
      `主机：${r.host}`,
      `端口：${r.port || '（默认）'}`,
      `路径：${r.pathname}`,
      `锚点：${r.hash || '（无）'}`
    ]
    if (r.params.length > 0) {
      lines.push('查询参数：')
      for (const p of r.params) lines.push(`  ${p.key} = ${p.value}`)
    } else {
      lines.push('查询参数：（无）')
    }
    return lines.join('\n')
  },
  'qizuo-cron-describe': (args) => {
    const expr = readString(args, 'expression')
    const check = validateCron(expr)
    if (!check.valid) throw new Error(check.error)
    const countRaw = args.count
    const count = typeof countRaw === 'number' && Number.isFinite(countRaw) ? countRaw : 5
    const runs = nextRuns(expr, Math.min(Math.max(1, Math.floor(count)), 20))
    const lines = [`表达式：${expr}`, `描述：${describeCron(expr)}`, '接下来执行时间：']
    for (const run of runs) lines.push(`  ${run}`)
    return lines.join('\n')
  },
  'qizuo-cron-build': (args) => {
    const freq = readString(args, 'frequency').toLowerCase() as CronFrequency
    if (!['minute', 'hour', 'daily', 'weekly', 'monthly'].includes(freq)) {
      throw new Error(`不支持的频率：${freq}`)
    }
    const num = (key: string, fallback: number): number => {
      const v = args[key]
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback
    }
    const rawDays = args.weekdays
    const weekdays = Array.isArray(rawDays)
      ? rawDays.filter((d): d is number => typeof d === 'number')
      : []
    const expr = buildCronExpression({
      frequency: freq,
      interval: num('interval', 1),
      minute: num('minute', 0),
      hour: num('hour', 0),
      weekdays,
      dayOfMonth: num('dayOfMonth', 1)
    })
    return `生成的 Cron 表达式：\n${expr}\n描述：${describeCron(expr)}`
  }
}

/** 取内置工具的处理器（未注册的工具返回 undefined） */
export function builtinMcpHandler(name: string): McpToolHandler | undefined {
  return HANDLERS[name]
}

/** 内置工具名清单（用于与 manifest 声明交叉校验） */
export const BUILTIN_MCP_HANDLER_NAMES = Object.keys(HANDLERS)

/** 元数据与实现是否一一对应（开发期自检，测试里断言） */
export function builtinMcpConsistency(): { missing: string[]; extra: string[] } {
  const metaNames = Object.keys(BUILTIN_MCP_TOOL_META)
  const handlerNames = Object.keys(HANDLERS)
  return {
    missing: metaNames.filter((n) => !handlerNames.includes(n)),
    extra: handlerNames.filter((n) => !metaNames.includes(n))
  }
}
