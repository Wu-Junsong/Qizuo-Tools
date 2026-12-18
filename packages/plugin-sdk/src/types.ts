/** 共享基础类型（零依赖，main / preload / renderer 共用）。 */

export type IpcCode =
  | 'OK'
  | 'INVALID_ARG'
  | 'NOT_FOUND'
  | 'PERMISSION_DENIED'
  | 'PLATFORM_UNSUPPORTED'
  | 'VALIDATION_FAILED'
  | 'DUPLICATE_ID'
  | 'INTERNAL_ERROR'

export interface IpcResult<T = unknown> {
  code: IpcCode
  data?: T
  message?: string
}

export type ToastKind = 'info' | 'success' | 'error'

export type ToolCategory = 'dev' | 'text' | 'media' | 'system' | 'other'
export type PlatformKey = 'win32' | 'darwin'
export type AppPlatform = 'win32' | 'darwin' | 'linux'
export type CapabilityId =
  | 'storage'
  | 'file'
  | 'clipboard'
  | 'notification'
  | 'shell'
  | 'systemInfo'
  | 'image'
  | 'screenColor'
  | 'mcp'
  | 'process'
  | 'localHttp'
  | 'everything'
  | 'lan'

export const TOOL_CATEGORIES: readonly ToolCategory[] = ['dev', 'text', 'media', 'system', 'other']

export const CAPABILITY_IDS: readonly CapabilityId[] = [
  'storage',
  'file',
  'clipboard',
  'notification',
  'shell',
  'systemInfo',
  'image',
  'screenColor',
  'mcp',
  'process',
  'localHttp',
  'everything',
  'lan'
]

export const CATEGORY_LABELS: Record<ToolCategory, string> = {
  dev: '开发辅助',
  text: '文本处理',
  media: '图片与多媒体',
  system: '系统与效率',
  other: '其他'
}

/**
 * 敏感能力：首次调用会弹窗向用户确认。
 * `mcp` 属于敏感能力——插件可以驱动外部进程与外部服务，必须由用户明确授权。
 * `process`（调用外部可执行程序）与 `localHttp`（访问本机 HTTP 服务）同样需要用户明确授权。
 */
export const SENSITIVE_CAPABILITIES: readonly CapabilityId[] = [
  'file',
  'clipboard',
  'shell',
  'screenColor',
  'mcp',
  'process',
  'localHttp',
  'everything',
  'lan'
]

/**
 * 敏感能力中的「只读探测」方法豁免表。
 *
 * 这些方法只读取本机状态、不执行任何外部代码，
 * 因此无需逐次弹窗确认（真正会执行代码的 `process.exec` 仍然需要授权）。
 * 作用是让用户一进页面就能知道外部依赖是否就绪，
 * 而不是先被弹窗拦住才能看到「未安装」。
 */
export const SENSITIVE_METHOD_EXEMPTIONS: Partial<Record<CapabilityId, readonly string[]>> = {
  process: ['which'],
  // 局域网能力里只读本机状态的两个方法：不产生网络副作用，无需弹窗
  lan: ['getLocalInfo', 'shareState']
}

export function isToolCategory(value: unknown): value is ToolCategory {
  return typeof value === 'string' && (TOOL_CATEGORIES as readonly string[]).includes(value)
}

export function isCapabilityId(value: unknown): value is CapabilityId {
  return typeof value === 'string' && (CAPABILITY_IDS as readonly string[]).includes(value)
}
