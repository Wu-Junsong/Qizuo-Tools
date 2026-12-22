import {
  AppError,
  CAPABILITY_LABELS,
  MSG,
  fmt,
  SENSITIVE_CAPABILITIES,
  SENSITIVE_METHOD_EXEMPTIONS,
  isCapabilityId,
  type CapabilityId,
  type PermissionDialogPayload,
  type PermissionRecord,
  type ToolManifest
} from '@qizuo/plugin-sdk'
import type { AuthRecordsRepo } from '../repositories/auth-records-repo'
import type { PermissionsRepo } from '../repositories/permissions-repo'

export type CallerWindowMeta = { kind: 'main' } | { kind: 'tool'; pluginId: string }

/** 敏感能力确认请求：字段即权限弹窗载荷（SDK PermissionDialogPayload 单一真源，PermissionDialog.vue 同构展示） */
export type PermissionConfirmRequest = PermissionDialogPayload

export type PermissionConfirmFn = (req: PermissionConfirmRequest) => Promise<'allow' | 'deny'>

export class PermissionDeniedError extends AppError {
  constructor(capability: CapabilityId) {
    super('PERMISSION_DENIED', fmt(MSG.PERM_DENIED, { cap: CAPABILITY_LABELS[capability] }))
    this.name = 'PermissionDeniedError'
  }
}

export interface PermissionServiceDeps {
  findManifest(pluginId: string): ToolManifest | null
  permissions: PermissionsRepo
  authRecords: AuthRecordsRepo
  confirm(req: PermissionConfirmRequest): Promise<'allow' | 'deny'>
}

/**
 * 权限裁决（只在 main）：
 * resolveCallerPluginId 双形态 → manifest 声明 → methods 白名单 → permissions 表 / 会话 denied → 敏感确认。
 */
export class PermissionService {
  private readonly sessionDenied = new Set<string>()

  constructor(private readonly deps: PermissionServiceDeps) {}

  private key(pluginId: string, capability: CapabilityId): string {
    return `${pluginId}:${capability}`
  }

  /**
   * 双形态解析：
   * - 独立工具窗口：取窗口绑定 pluginId（忽略载荷里的 id）
   * - 主窗口：以载荷 pluginId 为声明对象（同上下文可伪造，属 D7 已声明风险）
   */
  resolveCallerPluginId(meta: CallerWindowMeta | null | undefined, payloadPluginId: unknown): string {
    if (!meta) {
      throw new AppError('PERMISSION_DENIED', '未知窗口来源，已拒绝')
    }
    if (meta.kind === 'tool') {
      if (!meta.pluginId) throw new AppError('PERMISSION_DENIED', '工具窗口缺少插件绑定')
      return meta.pluginId
    }
    if (typeof payloadPluginId !== 'string' || payloadPluginId.length === 0) {
      throw new AppError('INVALID_ARG', '缺少插件 ID')
    }
    return payloadPluginId
  }

  /** 裁决并返回解析后的 pluginId；未授权时抛出 AppError(PERMISSION_DENIED) */
  async authorize(
    meta: CallerWindowMeta | null | undefined,
    payloadPluginId: unknown,
    capability: unknown,
    method: unknown
  ): Promise<string> {
    if (!isCapabilityId(capability)) throw new AppError('INVALID_ARG', '未知的能力类型')
    if (typeof method !== 'string' || method.length === 0) throw new AppError('INVALID_ARG', '缺少方法名')

    const pluginId = this.resolveCallerPluginId(meta, payloadPluginId)
    const manifest = this.deps.findManifest(pluginId)
    if (!manifest) throw new AppError('PERMISSION_DENIED', '未找到该工具的声明')

    const decl = manifest.capabilities.find((c) => c.id === capability)
    const capLabel = CAPABILITY_LABELS[capability]
    if (!decl) throw new PermissionDeniedError(capability)
    if (decl.methods && decl.methods.length > 0 && !decl.methods.includes(method)) {
      throw new PermissionDeniedError(capability)
    }

    const key = this.key(pluginId, capability)
    if (this.sessionDenied.has(key)) throw new PermissionDeniedError(capability)
    if (this.deps.permissions.isGranted(pluginId, capability)) return pluginId

    const sensitive = SENSITIVE_CAPABILITIES.includes(capability)
    if (!sensitive) {
      this.deps.permissions.grant(pluginId, capability, Date.now())
      this.deps.authRecords.add(pluginId, capability, 'granted', Date.now())
      return pluginId
    }

    // 只读探测方法（如 process.which）不执行任何代码，直接放行。
    // 注意此处**不能**登记为已授权：授权是能力级的，一旦登记，
    // 同能力的真正执行方法（process.exec）也会被一并放行。
    const exempted = SENSITIVE_METHOD_EXEMPTIONS[capability]?.includes(method) ?? false
    if (exempted) return pluginId

    const decision = await this.deps.confirm({
      title: '权限确认',
      message: fmt(MSG.PERM_TITLE, { tool: manifest.name, cap: capLabel }),
      detail: fmt(MSG.PERM_DETAIL, { reason: decl.reason }),
      allowLabel: MSG.PERM_ALLOW,
      denyLabel: MSG.PERM_DENY
    })
    if (decision === 'allow') {
      this.deps.permissions.grant(pluginId, capability, Date.now())
      this.deps.authRecords.add(pluginId, capability, 'granted', Date.now())
      return pluginId
    }
    this.sessionDenied.add(key)
    this.deps.authRecords.add(pluginId, capability, 'denied', Date.now())
    throw new PermissionDeniedError(capability)
  }

  list(pluginId?: string): PermissionRecord[] {
    const rows = this.deps.permissions.list(pluginId)
    const records: PermissionRecord[] = rows
      .filter((r) => r.decision === 'granted')
      .map((r) => ({
        pluginId: r.pluginId,
        capability: r.capability,
        decision: 'granted' as const,
        decidedAt: r.decidedAt
      }))
    for (const key of this.sessionDenied) {
      const [pid, cap] = key.split(':')
      if (!pid || !cap) continue
      if (pluginId && pid !== pluginId) continue
      if (!isCapabilityId(cap)) continue
      records.push({ pluginId: pid, capability: cap, decision: 'denied', decidedAt: 0 })
    }
    return records
  }

  revoke(pluginId: string, capability: CapabilityId): void {
    this.deps.permissions.deleteOne(pluginId, capability)
    this.sessionDenied.delete(this.key(pluginId, capability))
    this.deps.authRecords.add(pluginId, capability, 'revoked', Date.now())
  }

  /** 供测试/管理：清空会话级拒绝（模拟重启） */
  resetSession(): void {
    this.sessionDenied.clear()
  }
}
