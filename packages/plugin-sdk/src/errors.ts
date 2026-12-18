import type { CapabilityId, IpcCode, IpcResult } from './types'

/** 错误码默认中文文案（唯一真源）。 */
export const DEFAULT_MESSAGES: Record<IpcCode, string> = {
  OK: '',
  INVALID_ARG: '参数不合法，请检查后重试',
  NOT_FOUND: '未找到相关内容',
  PERMISSION_DENIED: '没有权限执行该操作',
  PLATFORM_UNSUPPORTED: '当前平台不支持该功能',
  VALIDATION_FAILED: '数据校验未通过，请检查输入',
  DUPLICATE_ID: '已存在相同 ID 的插件',
  INTERNAL_ERROR: '操作失败，请稍后重试'
}

export class AppError extends Error {
  constructor(
    public code: IpcCode,
    message?: string,
    public override cause?: unknown
  ) {
    super(message ?? DEFAULT_MESSAGES[code])
    this.name = 'AppError'
  }
}

export function toIpcResult(err: unknown): IpcResult<never> {
  if (err instanceof AppError) {
    return { code: err.code, message: err.message }
  }
  return { code: 'INTERNAL_ERROR', message: DEFAULT_MESSAGES.INTERNAL_ERROR }
}

/** 能力中文名（权限确认框、权限列表展示用）。 */
export const CAPABILITY_LABELS: Record<CapabilityId, string> = {
  storage: '本地存储',
  file: '文件读写',
  clipboard: '剪贴板',
  notification: '系统通知',
  shell: '打开外部链接',
  systemInfo: '系统信息',
  image: '图片处理',
  screenColor: '屏幕取色',
  mcp: '外部 MCP 服务',
  process: '执行外部程序',
  localHttp: '访问本机服务',
  everything: 'Everything 文件索引',
  lan: '局域网传输'
}

/** 产品固定中文文案（与 PRD §7.7 的 16 条逐字对应；模板用 {name} 占位）。 */
export const MSG = {
  SEARCH_EMPTY: '没有找到相关工具',
  SEARCH_CLEAR: '清除关键词',
  PERM_TITLE: '“{tool}”想要使用{cap}',
  PERM_DETAIL: '用途：{reason}',
  PERM_ALLOW: '允许',
  PERM_DENY: '拒绝',
  PERM_DENIED: '未授权{cap}，本次会话内该功能不可用；可在“工具管理 → 该工具详情”里重新授予',
  KV_QUOTA: '该工具保存的数据已达上限（5MB），请先清理部分数据',
  KV_ITEM_TOO_LARGE: '单条数据不能超过 1MB',
  PERM_DENIED_SHORT: '未授权{cap}，本次会话内该功能不可用',
  TOOL_LOAD_FAILED: '该工具加载失败：{reason}',
  TOOL_ERROR_TITLE: '该工具发生错误',
  TOOL_ERROR_SUB: '只影响这个工具，其他工具可正常使用',
  TOOL_RETRY: '重试',
  TOOL_RESET: '重置此工具',
  IMPORT_STRUCTURE: '导入失败：插件结构不合法',
  IMPORT_VERSION: '导入失败：插件版本不支持',
  IMPORT_PLATFORM: '导入失败：当前平台不支持该插件',
  IMPORT_DUPLICATE: '导入失败：已存在同 ID 的插件（请先删除或改用更新覆盖）',
  IMPORT_ENTRY: '导入失败：插件缺少入口文件或未导出 mount 函数',
  SHORTCUT_TAKEN: '快捷键已被占用，请换一个组合',
  AUTOSTART_ON:
    'Qizuo 已开启开机自启，下次开机将静默驻留在托盘（Windows 11 的托盘图标可能默认收在“^”里）',
  AUTOSTART_FAILED: '无法开启开机自启，请检查系统设置后重试',
  TRAY_MINIMIZED_HINT: 'Qizuo 已最小化到托盘，右键托盘图标可退出',
  UNINSTALL_TITLE: '卸载 Qizuo 工具箱？',
  UNINSTALL_ACK: '我已知晓：将永久删除全部数据且不可恢复',
  UNINSTALL_CONFIRM: '确认卸载',
  UNINSTALL_CANCEL: '取消',
  UNINSTALL_DONE: 'Qizuo 工具箱已彻底卸载',
  UNINSTALL_DEV: '开发环境不支持卸载（当前为源码运行）',
  DB_CORRUPT_NOTICE: '检测到本地数据损坏，已备份原文件并恢复默认设置',
  DB_MIGRATE_FAILED: '本地数据库升级失败，原数据已备份到 {file}',
  UPGRADED_NOTICE: '已安装 v{version}，你的设置、收藏与本地插件已保留',
  TOOL_CLEAR_DATA_CONFIRM:
    '清空“{tool}”的全部数据？仅清空该工具数据，其他工具不受影响，且不可撤销',
  TOOL_RESET_DONE: '已重置本次输入与结果',
  COPY_FAILED: '复制失败，请手动选择文本复制',
  GUIDE_NOT_FOUND: '未找到插件开发指南',
  GUIDE_OPEN_FAILED: '无法打开插件开发指南',
  DIAGNOSTICS_SAVED: '诊断信息已导出',
  UNINSTALL_CONFIRM_REQUIRED: '卸载前请先勾选“我已知晓”',
  RESET_ALL_CONFIRM: '清空全部工具数据？仅清空各工具保存的数据，收藏与启停状态不受影响',
  RESTORE_DEFAULT_CONFIRM: '恢复默认设置？主题、快捷键等将恢复初始值，工具数据不会被删除',
  RECENT_CLEAR_CONFIRM: '清空最近使用记录？收藏不受影响',
  WINDOW_UNSUPPORTED: '当前窗口不支持该操作'
} as const

export type MsgKey = keyof typeof MSG

/** 把 `{name}` 占位替换为实际值。 */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = vars[key]
    return value === undefined ? match : String(value)
  })
}

export function msg(key: MsgKey, vars?: Record<string, string | number>): string {
  const template: string = MSG[key]
  return vars ? fmt(template, vars) : template
}
