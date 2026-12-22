import { app } from 'electron'
import { createWriteStream, type WriteStream } from 'node:fs'
import { copyFile, mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import { AppError } from '@qizuo/plugin-sdk'
import type { RecordFileItem } from '@qizuo/plugin-sdk'
import type { Logger } from '../shared/logger'

/** 一个录制写入会话：token → 追加式写入流 */
interface RecordWriteSession {
  token: string
  filePath: string
  stream: WriteStream
  /** 已写入字节数（含缓冲，最终以磁盘 stat 为准） */
  bytes: number
  closed: boolean
}

/**
 * 录制分块落盘服务。
 *
 * 渲染层 MediaRecorder 按 1s timeslice 产出 webm 分块（base64），经 RECORD_WRITE_CHUNK
 * 逐块追加到 RECORD_START 时建立的写入流；边录边写盘，中断的会话由 abort 删除半成品。
 * 录制默认存到「安装目录/Recordings」，可在列表里另存到任意位置；
 * 显式传路径时（兼容旧流程）只做格式与绝对路径校验。
 */
export class RecordWriteService {
  private readonly sessions = new Map<string, RecordWriteSession>()

  constructor(private readonly deps: { logger: Logger }) {}

  /** 录制默认目录：安装目录下 Recordings（打包后即安装根目录，dev 为 electron dist 下的 Recordings） */
  private defaultDir(): string {
    return join(app.getPath('exe'), '..', 'Recordings')
  }

  /** 默认输出文件名：录屏-年月日-时分秒.webm（同秒重备由调用层避免，这里直接覆盖同名文件） */
  private defaultFilePath(now = new Date()): string {
    const p = (n: number): string => String(n).padStart(2, '0')
    const name = `录屏-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.webm`
    return join(this.defaultDir(), name)
  }

  /** 建立写入会话并返回 token 与实际输出路径（不传路径时落到默认目录） */
  async start(filePath?: string): Promise<{ token: string; filePath: string }> {
    let p = typeof filePath === 'string' ? filePath.trim() : ''
    if (p) {
      if (!isAbsolute(p)) throw new AppError('INVALID_ARG', '录制输出必须是绝对路径')
      if (!p.toLowerCase().endsWith('.webm')) {
        throw new AppError('INVALID_ARG', '录制输出必须是 .webm 文件')
      }
    } else {
      p = this.defaultFilePath()
      try {
        await mkdir(this.defaultDir(), { recursive: true })
      } catch (err) {
        this.deps.logger.warn('record-mkdir-failed', err)
        throw new AppError('INTERNAL_ERROR', '无法创建录制默认目录（无写入权限）')
      }
    }
    let stream: WriteStream
    try {
      stream = createWriteStream(p, { flags: 'w' })
    } catch (err) {
      this.deps.logger.warn('record-create-stream-failed', err)
      throw new AppError('INTERNAL_ERROR', '无法创建录制输出文件（路径不存在或无写入权限）')
    }
    const token = `record-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
    const session: RecordWriteSession = { token, filePath: p, stream, bytes: 0, closed: false }
    stream.on('error', (err) => {
      this.deps.logger.warn('record-write-error', `${session.filePath} ${String(err)}`)
    })
    this.sessions.set(token, session)
    return { token, filePath: p }
  }

  /** 列出默认目录下的录制文件（按修改时间倒序），目录不存在返回空数组 */
  async list(): Promise<RecordFileItem[]> {
    const dir = this.defaultDir()
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return []
    }
    const items: RecordFileItem[] = []
    for (const name of names) {
      if (!name.toLowerCase().endsWith('.webm')) continue
      try {
        const info = await stat(join(dir, name))
        if (!info.isFile()) continue
        items.push({ name, path: join(dir, name), size: info.size, mtimeMs: info.mtimeMs })
      } catch {
        // 并发删除等场景：跳过读不到的文件
      }
    }
    return items.sort((a, b) => b.mtimeMs - a.mtimeMs)
  }

  /** 另存为：把默认目录里的录制复制到目标位置（保留原文件；目标存在时覆盖） */
  async saveAs(from: string, to: string): Promise<{ size: number }> {
    const src = typeof from === 'string' ? from.trim() : ''
    const dst = typeof to === 'string' ? to.trim() : ''
    if (!src || !isAbsolute(src) || !src.toLowerCase().endsWith('.webm')) {
      throw new AppError('INVALID_ARG', '源文件路径不合法')
    }
    if (!dst || !isAbsolute(dst) || !dst.toLowerCase().endsWith('.webm')) {
      throw new AppError('INVALID_ARG', '目标路径不合法')
    }
    if (!src.startsWith(this.defaultDir())) {
      throw new AppError('INVALID_ARG', '只能另存默认目录里的录制文件')
    }
    try {
      await copyFile(src, dst)
    } catch (err) {
      this.deps.logger.warn('record-save-as-failed', err)
      throw new AppError('INTERNAL_ERROR', '另存失败（目标位置不可写）')
    }
    const info = await stat(dst).catch(() => null)
    return { size: info?.size ?? 0 }
  }

  /** 追加一个 base64 分块，返回实际写入字节数 */
  writeChunk(token: string, chunk: string): number {
    const session = this.require(token)
    if (session.closed) throw new AppError('INTERNAL_ERROR', '录制写入会话已结束')
    if (typeof chunk !== 'string' || chunk.length === 0) return 0
    const buf = Buffer.from(chunk, 'base64')
    if (buf.length === 0) return 0
    session.stream.write(buf)
    session.bytes += buf.length
    return buf.length
  }

  /** 收尾：关闭写入流并返回落盘后的文件大小（字节） */
  async stop(token: string): Promise<{ size: number }> {
    const session = this.require(token)
    await this.close(session)
    try {
      const info = await stat(session.filePath)
      this.deps.logger.info('record-stopped', `${session.filePath} ${info.size}B`)
      return { size: info.size }
    } catch (err) {
      this.deps.logger.warn('record-stat-failed', err)
      throw new AppError('INTERNAL_ERROR', '读取录制文件大小失败（写入可能未成功）')
    }
  }

  /** 取消：关闭写入流并删除半成品文件（文件不存在时静默成功） */
  async abort(token: string): Promise<boolean> {
    const session = this.sessions.get(token)
    if (!session) return false
    await this.close(session)
    try {
      await unlink(session.filePath)
    } catch {
      // 半成品可能还没落到磁盘，删不掉不算失败
    }
    this.deps.logger.info('record-aborted', session.filePath)
    return true
  }

  /** 应用退出时收尾全部会话，避免残留未关闭的文件句柄 */
  disposeAll(): void {
    for (const session of [...this.sessions.values()]) {
      void this.close(session)
    }
  }

  private require(token: string): RecordWriteSession {
    const session = typeof token === 'string' ? this.sessions.get(token) : undefined
    if (!session) throw new AppError('NOT_FOUND', '录制会话不存在或已结束')
    return session
  }

  private async close(session: RecordWriteSession): Promise<void> {
    if (!session.closed) {
      session.closed = true
      // end 会等缓冲全部刷盘后触发回调，保证 stop 返回时文件完整
      await new Promise<void>((resolve) => session.stream.end(resolve))
    }
    this.sessions.delete(session.token)
  }
}
