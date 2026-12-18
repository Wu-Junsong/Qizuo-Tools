import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

export interface Logger {
  info(event: string, detail?: unknown): void
  warn(event: string, detail?: unknown): void
  error(event: string, detail?: unknown): void
}

const MAX_LOG_BYTES = 1024 * 1024

function stringifyDetail(detail: unknown): string {
  if (detail === undefined) return ''
  if (typeof detail === 'string') return detail
  if (detail instanceof Error) return `${detail.name}: ${detail.message}`
  try {
    return JSON.stringify(detail)
  } catch {
    return String(detail)
  }
}

export function createLogger(logDir: string, echo = false): Logger {
  const file = join(logDir, 'main.log')
  const write = (level: 'INFO' | 'WARN' | 'ERROR', event: string, detail?: unknown): void => {
    const line = `[${new Date().toISOString()}] [${level}] ${event}${detail === undefined ? '' : ` ${stringifyDetail(detail)}`}\n`
    try {
      mkdirSync(logDir, { recursive: true })
      if (existsSync(file) && statSync(file).size > MAX_LOG_BYTES) {
        renameSync(file, `${file}.1`)
      }
      appendFileSync(file, line, 'utf8')
    } catch {
      // 日志写入失败不得影响主流程
    }
    if (echo && level !== 'INFO') console.error(line.trimEnd())
  }
  return {
    info: (event, detail) => write('INFO', event, detail),
    warn: (event, detail) => write('WARN', event, detail),
    error: (event, detail) => write('ERROR', event, detail)
  }
}

export const silentLogger: Logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined
}
