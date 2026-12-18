import { AppError, DEFAULT_MESSAGES } from '@qizuo/plugin-sdk'

export function isCorruptionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /SQLITE_CORRUPT|SQLITE_NOTADB|file is not a database|malformed|quick_check/i.test(msg)
}

export function isBusyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked/i.test(msg)
}

export function isFullError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /SQLITE_FULL|database or disk is full/i.test(msg)
}

export function isConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /SQLITE_CONSTRAINT|constraint failed/i.test(msg)
}

/** SQLite 错误 → AppError 映射（docs/02 §2 D8 映射表）。 */
export function mapSqliteError(err: unknown): AppError {
  if (err instanceof AppError) return err
  if (isConstraintError(err)) {
    return new AppError('VALIDATION_FAILED', DEFAULT_MESSAGES.VALIDATION_FAILED, err)
  }
  if (isBusyError(err)) {
    return new AppError('INTERNAL_ERROR', '本地数据库正忙，请稍后重试', err)
  }
  if (isFullError(err)) {
    return new AppError('INTERNAL_ERROR', '磁盘空间不足，请清理磁盘后重试', err)
  }
  if (isCorruptionError(err)) {
    return new AppError('INTERNAL_ERROR', '本地数据文件已损坏', err)
  }
  return new AppError('INTERNAL_ERROR', DEFAULT_MESSAGES.INTERNAL_ERROR, err)
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 对 SQLITE_BUSY/LOCKED 做 3 次重试（20/50/100ms），其余立即抛出映射后的 AppError。 */
export async function retryOnBusy<T>(fn: () => T): Promise<T> {
  const delays = [20, 50, 100]
  for (let attempt = 0; ; attempt += 1) {
    try {
      return fn()
    } catch (err) {
      if (!isBusyError(err) || attempt >= delays.length) throw mapSqliteError(err)
      await sleep(delays[attempt] ?? 100)
    }
  }
}
