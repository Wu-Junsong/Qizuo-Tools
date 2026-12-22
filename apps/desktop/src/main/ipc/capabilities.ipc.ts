import {
  AppError,
  CH,
  isCapabilityId,
  type AuthRecord,
  type PermissionRecord
} from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke, isRecord } from './guard'

export function registerCapabilitiesIpc(): void {
  handleInvoke<unknown>(CH.CAP_INVOKE, (payload, meta, event) => {
    // 覆盖层 / 权限确认窗口不是插件宿主，不允许调用能力
    // （提前 throw 顺带把 meta 收窄成 CallerWindowMeta，主/工具窗口才继续往下走）
    if (meta.kind === 'overlay') throw new AppError('PERMISSION_DENIED', '覆盖层窗口不允许调用能力')
    if (meta.kind === 'permission') {
      throw new AppError('PERMISSION_DENIED', '权限确认窗口不允许调用能力')
    }
    // 带上调用方窗口 id：抓屏隐藏窗口后要把焦点还给发起方
    return getRuntime().capabilities.invoke(meta, payload, event.sender.id)
  })

  handleInvoke<PermissionRecord[]>(CH.PERM_LIST, (payload) => {
    const pluginId =
      isRecord(payload) && typeof payload.pluginId === 'string' ? payload.pluginId : undefined
    return getRuntime().permissions.list(pluginId)
  })

  handleInvoke<boolean>(CH.PERM_REVOKE, (payload) => {
    if (
      !isRecord(payload) ||
      typeof payload.pluginId !== 'string' ||
      !isCapabilityId(payload.capability)
    ) {
      throw new AppError('INVALID_ARG', '撤回参数不合法')
    }
    getRuntime().permissions.revoke(payload.pluginId, payload.capability)
    return true
  })

  handleInvoke<AuthRecord[]>(CH.PERM_RECORDS, () => {
    return getRuntime().authRecordsRepo.list()
  })
}
