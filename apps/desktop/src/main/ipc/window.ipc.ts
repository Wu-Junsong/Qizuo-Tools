import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { AppError, CH, type SelfState, type WindowState } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  const win = BrowserWindow.fromWebContents(event.sender)
  return win && !win.isDestroyed() ? win : null
}

export function registerWindowIpc(): void {
  handleInvoke<SelfState>(CH.WINDOW_SELF_STATE, (_payload, meta) => {
    const rt = getRuntime()
    const pluginId = meta.kind === 'tool' ? meta.pluginId : null
    return {
      mode: meta.kind === 'tool' ? 'window' : 'main',
      pluginId,
      platform: process.platform === 'darwin' ? 'darwin' : 'win32',
      manifest: pluginId ? rt.registry.getManifest(pluginId) : null
    }
  })

  // 自定义标题栏：最小化 / 最大化与还原 / 关闭（主窗口关闭走 close 事件，遵循“关闭到托盘”设置）
  handleInvoke<boolean>(CH.WINDOW_MINIMIZE, (_payload, _meta, event) => {
    const win = senderWindow(event)
    if (!win) return false
    win.minimize()
    return true
  })

  handleInvoke<{ maximized: boolean }>(CH.WINDOW_TOGGLE_MAXIMIZE, (_payload, _meta, event) => {
    const win = senderWindow(event)
    if (!win) return { maximized: false }
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return { maximized: win.isMaximized() }
  })

  handleInvoke<boolean>(CH.WINDOW_CLOSE, (_payload, _meta, event) => {
    const win = senderWindow(event)
    if (!win) return false
    win.close()
    return true
  })

  handleInvoke<WindowState>(CH.WINDOW_STATE, (_payload, _meta, event) => {
    const win = senderWindow(event)
    return {
      maximized: win ? win.isMaximized() : false,
      visible: win ? win.isVisible() : false,
      focused: win ? win.isFocused() : false
    }
  })

  // 独立窗口打开工具：同一工具复用已有窗口；主窗口调用时记录最近打开的工具
  handleInvoke<{ windowId?: number }>(CH.WINDOW_OPEN_TOOL, (payload) => {
    if (
      !isRecord(payload) ||
      typeof payload.pluginId !== 'string' ||
      (payload.mode !== 'window' && payload.mode !== 'workspace')
    ) {
      throw new AppError('INVALID_ARG', '打开工具参数不合法')
    }
    if (payload.mode !== 'window') return {}
    const rt = getRuntime()
    const descriptor = rt.registry.get(payload.pluginId)
    if (!descriptor) throw new AppError('NOT_FOUND', '未找到该工具')
    if (!descriptor.enabled) throw new AppError('VALIDATION_FAILED', '该工具已停用，可在「工具管理」中启用')
    if (!descriptor.platformSupported) throw new AppError('PLATFORM_UNSUPPORTED', '当前平台不支持该工具')
    const result = rt.windows.openToolWindow(payload.pluginId, descriptor.manifest.name)
    rt.settings.patchInternal({ lastToolId: payload.pluginId })
    return result
  })
}
