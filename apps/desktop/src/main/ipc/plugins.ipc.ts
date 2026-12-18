import { shell } from 'electron'
import { join } from 'node:path'
import { AppError, CH, type ImportResult, type PluginDescriptor } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

function requireIdString(payload: unknown): string {
  if (!isRecord(payload) || typeof payload.id !== 'string' || payload.id.length === 0) {
    throw new AppError('INVALID_ARG', '缺少插件 ID')
  }
  return payload.id
}

export function registerPluginsIpc(): void {
  handleInvoke<PluginDescriptor[]>(CH.PLUGINS_LIST, () => getRuntime().registry.list())

  handleInvoke<PluginDescriptor>(CH.PLUGINS_SET_ENABLED, async (payload) => {
    if (!isRecord(payload) || typeof payload.id !== 'string' || typeof payload.enabled !== 'boolean') {
      throw new AppError('INVALID_ARG', '启停参数不合法')
    }
    const rt = getRuntime()
    const descriptor = rt.registry.setEnabled(payload.id, payload.enabled)
    if (!payload.enabled) rt.windows.closeToolWindow(payload.id)
    // 插件启停会改变 MCP 工具清单，需要重建注册表
    await rt.mcp.refresh()
    rt.windows.broadcastPluginsChanged(rt.registry.list())
    return descriptor
  })

  handleInvoke<boolean>(CH.PLUGINS_HAS_DATA, (payload) => {
    return getRuntime().storage.hasAny(requireIdString(payload))
  })

  handleInvoke<boolean>(CH.PLUGINS_PLATFORM_SUPPORTED, (payload) => {
    const id = requireIdString(payload)
    const descriptor = getRuntime().registry.get(id)
    if (!descriptor) throw new AppError('NOT_FOUND', '未找到该插件')
    return descriptor.platformSupported
  })

  handleInvoke<boolean>(CH.PLUGINS_SET_TRUSTED, async (payload) => {
    if (!isRecord(payload) || typeof payload.id !== 'string' || typeof payload.trusted !== 'boolean') {
      throw new AppError('INVALID_ARG', '信任参数不合法')
    }
    const rt = getRuntime()
    rt.registry.setTrusted(payload.id, payload.trusted)
    if (!payload.trusted) rt.windows.closeToolWindow(payload.id)
    // 信任状态决定插件是否参与 MCP，需要重建注册表
    await rt.mcp.refresh()
    rt.windows.broadcastPluginsChanged(rt.registry.list())
    return true
  })

  handleInvoke<boolean>(CH.PLUGINS_REVEAL_FOLDER, async (payload) => {
    const id = requireIdString(payload)
    const rt = getRuntime()
    const descriptor = rt.registry.get(id)
    if (!descriptor) throw new AppError('NOT_FOUND', '未找到该插件')
    if (descriptor.kind !== 'local' || !descriptor.installPath) {
      throw new AppError('VALIDATION_FAILED', '内置工具没有可打开的插件目录')
    }
    const target = join(rt.userDataDir, descriptor.installPath)
    const error = await shell.openPath(target)
    if (error) throw new AppError('INTERNAL_ERROR', '无法打开插件目录')
    return true
  })

  // 本地插件导入 / 更新 / 删除（plugin-installer）
  handleInvoke<ImportResult | null>(CH.PLUGINS_IMPORT, async () => {
    const rt = getRuntime()
    const result = await rt.installer.importPlugin()
    if (result) {
      await rt.mcp.refresh()
      rt.windows.broadcastPluginsChanged(rt.registry.list())
    }
    return result
  })

  handleInvoke<ImportResult | null>(CH.PLUGINS_UPDATE, async (payload) => {
    const id = requireIdString(payload)
    const rt = getRuntime()
    const result = await rt.installer.updatePlugin(id)
    if (result) {
      // 关闭该工具的独立窗口，让新版本下次重新加载
      rt.windows.closeToolWindow(id)
      await rt.mcp.refresh()
      rt.windows.broadcastPluginsChanged(rt.registry.list())
    }
    return result
  })

  handleInvoke<boolean>(CH.PLUGINS_REMOVE, async (payload) => {
    if (!isRecord(payload) || typeof payload.id !== 'string' || typeof payload.deleteData !== 'boolean') {
      throw new AppError('INVALID_ARG', '移除插件参数不合法')
    }
    const rt = getRuntime()
    rt.windows.closeToolWindow(payload.id)
    await rt.installer.removePlugin(payload.id, payload.deleteData)
    await rt.mcp.refresh()
    rt.windows.broadcastPluginsChanged(rt.registry.list())
    return true
  })
}
