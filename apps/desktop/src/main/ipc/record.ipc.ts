import { BrowserWindow, desktopCapturer } from 'electron'
import { CH, type RecordFileItem, type RecordSourceType, type RecordSourceInfo } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

/** getSources 缩略图默认尺寸（列表网格展示足够） */
const DEFAULT_THUMBNAIL = { width: 320, height: 180 }

/**
 * 屏幕录制专用通道（内置工具专用内部通道，不走能力权限模型）：
 * 主窗口 / 独立工具窗口渲染层取 desktopCapturer 源、建分块写入会话；
 * 区域选择覆盖窗经 RECORD_REGION_DONE 回传框选结果（守卫已限制仅覆盖窗可调）。
 */
export function registerRecordIpc(): void {
  handleInvoke<RecordSourceInfo[]>(CH.RECORD_GET_SOURCES, async (payload) => {
    const types = parseTypes(payload)
    const size = parseThumbnailSize(payload)
    const sources = await desktopCapturer.getSources({ types, thumbnailSize: size })
    // 过滤掉本应用自己的窗口：录自己只会得到无限镜像画面，不是合法目标
    const own = new Set(
      BrowserWindow.getAllWindows()
        .map((w) => w.getMediaSourceId())
        .filter(Boolean)
    )
    return sources
      .filter((s) => !own.has(s.id))
      .map((s) => ({
        id: s.id,
        name: s.name,
        thumbnail: s.thumbnail.toDataURL(),
        ...(s.display_id ? { displayId: s.display_id } : {})
      }))
  })

  handleInvoke<{ token: string; filePath: string }>(CH.RECORD_START, (payload) => {
    const filePath = isRecord(payload) && typeof payload.filePath === 'string' ? payload.filePath : ''
    return getRuntime().recordWrite.start(filePath || undefined)
  })

  handleInvoke<RecordFileItem[]>(CH.RECORD_LIST, () => getRuntime().recordWrite.list())

  handleInvoke<boolean>(CH.RECORD_FRAME_SHOW, async (payload) => {
    if (!isRecord(payload) || !isRecord(payload.rect)) throw new Error('边框参数不完整')
    const rect = payload.rect
    const origin = isRecord(payload.display) ? payload.display : {}
    const left = Number(rect.left)
    const top = Number(rect.top)
    const width = Number(rect.width)
    const height = Number(rect.height)
    const x = Number(origin.x)
    const y = Number(origin.y)
    if (![left, top, width, height, x, y].every((n) => Number.isFinite(n))) {
      throw new Error('边框参数不合法')
    }
    await getRuntime().recordFrame.show({ left, top, width, height }, { x, y })
    return true
  })

  handleInvoke<boolean>(CH.RECORD_FRAME_HIDE, () => {
    getRuntime().recordFrame.hide()
    return true
  })

  handleInvoke<{ size: number }>(CH.RECORD_SAVE_AS, (payload) => {
    if (!isRecord(payload) || typeof payload.from !== 'string' || typeof payload.to !== 'string') {
      throw new Error('另存参数不完整')
    }
    return getRuntime().recordWrite.saveAs(payload.from, payload.to)
  })

  handleInvoke<{ written: number }>(CH.RECORD_WRITE_CHUNK, (payload) => {
    if (!isRecord(payload) || typeof payload.token !== 'string' || typeof payload.chunk !== 'string') {
      throw new Error('分块写入参数不完整')
    }
    return { written: getRuntime().recordWrite.writeChunk(payload.token, payload.chunk) }
  })

  handleInvoke<{ size: number }>(CH.RECORD_STOP, (payload) => {
    if (!isRecord(payload) || typeof payload.token !== 'string') {
      throw new Error('停止录制参数不完整')
    }
    return getRuntime().recordWrite.stop(payload.token)
  })

  handleInvoke<boolean>(CH.RECORD_ABORT, (payload) => {
    if (!isRecord(payload) || typeof payload.token !== 'string') {
      throw new Error('取消录制参数不完整')
    }
    return getRuntime().recordWrite.abort(payload.token)
  })

  handleInvoke(CH.RECORD_REGION_START, (_payload, _meta, event) => {
    // 区域选择结果经 Promise 回传；restore 聚焦时需要发起方的宿主窗口 id
    // （WebContents 在此版本类型里没有 getOwnerBrowserWindow，用窗口列表反查宿主）
    const ownerWin = BrowserWindow.getAllWindows().find((w) => w.webContents.id === event.sender.id)
    return getRuntime().recordRegion.start(ownerWin?.id)
  })

  handleInvoke<boolean>(CH.RECORD_REGION_DONE, (payload, _meta, event) => {
    if (!isRecord(payload)) throw new Error('区域选择结果格式不正确')
    getRuntime().recordRegion.submit(event.sender.id, {
      cancelled: payload.cancelled === true,
      rect: parseRect(payload.rect),
      clientWidth: toFiniteNumber(payload.clientWidth),
      clientHeight: toFiniteNumber(payload.clientHeight)
    })
    return true
  })
}

/** 解析 getSources 的 types 参数：必须是 screen / window 的非空数组 */
function parseTypes(payload: unknown): RecordSourceType[] {
  if (!isRecord(payload) || !Array.isArray(payload.types) || payload.types.length === 0) {
    throw new Error('缺少录制源类型')
  }
  const types = payload.types.filter(
    (t): t is RecordSourceType => t === 'screen' || t === 'window'
  )
  if (types.length === 0) throw new Error('录制源类型不合法')
  return types
}

/** 解析可选的缩略图尺寸（限幅防滥用） */
function parseThumbnailSize(payload: unknown): { width: number; height: number } {
  if (!isRecord(payload) || !isRecord(payload.thumbnailSize)) return DEFAULT_THUMBNAIL
  const w = toFiniteNumber(payload.thumbnailSize.width)
  const h = toFiniteNumber(payload.thumbnailSize.height)
  return {
    width: Math.min(Math.max(Math.round(w || DEFAULT_THUMBNAIL.width), 32), 640),
    height: Math.min(Math.max(Math.round(h || DEFAULT_THUMBNAIL.height), 32), 640)
  }
}

function parseRect(value: unknown): { left: number; top: number; width: number; height: number } | undefined {
  if (!isRecord(value)) return undefined
  const left = toFiniteNumber(value.left)
  const top = toFiniteNumber(value.top)
  const width = toFiniteNumber(value.width)
  const height = toFiniteNumber(value.height)
  if (left === 0 && top === 0 && width === 0 && height === 0) return undefined
  return { left, top, width, height }
}

function toFiniteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}
