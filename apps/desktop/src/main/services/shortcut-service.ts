import { globalShortcut } from 'electron'
import {
  AppError,
  MSG,
  type ShortcutScope,
  type ShortcutValidateResult,
  type Shortcuts
} from '@qizuo/plugin-sdk'
import type { SettingsStore } from './settings-store'

const MODIFIER_RE = /^(CommandOrControl|Command|Cmd|Control|Ctrl|Alt|Option|Shift)$/
const RESERVED = new Set([
  'CommandOrControl+Q',
  'CommandOrControl+W',
  'CommandOrControl+R',
  'CommandOrControl+Shift+I',
  'CommandOrControl+Shift+R',
  'CommandOrControl+Shift+W',
  'Alt+F4',
  'F11',
  'F12'
])

export function normalizeAccelerator(input: string): string {
  return input
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('+')
}

export function validateAccelerator(
  payload: { scope: ShortcutScope; accelerator: string },
  current: Shortcuts
): ShortcutValidateResult {
  const accel = normalizeAccelerator(payload.accelerator)
  if (!accel) return { ok: false, message: '请设置快捷键组合' }
  const parts = accel.split('+')
  const key = parts[parts.length - 1] ?? ''
  const mods = parts.slice(0, -1)
  if (!key) return { ok: false, message: '快捷键缺少主键' }
  if (mods.length === 0) {
    return { ok: false, message: '快捷键需要包含修饰键（Ctrl / Cmd / Alt / Shift）' }
  }
  if (!mods.every((m) => MODIFIER_RE.test(m))) {
    return { ok: false, message: '包含不支持的修饰键' }
  }
  if (key === 'Escape' || key === 'Esc' || key === 'Tab' || key === 'Enter' || key === 'Space') {
    return { ok: false, message: 'Esc、Tab、Enter、Space 不能单独作为快捷键主键' }
  }
  if (RESERVED.has(accel)) {
    return { ok: false, message: MSG.SHORTCUT_TAKEN }
  }
  const otherScope: ShortcutScope = payload.scope === 'toggleWindow' ? 'openSearch' : 'toggleWindow'
  if (normalizeAccelerator(current[otherScope]) === accel) {
    return { ok: false, conflictWith: otherScope, message: MSG.SHORTCUT_TAKEN }
  }
  return { ok: true }
}

/** 系统级快捷键（唤起/隐藏主窗口）的注册、切换（失败回滚）与释放。 */
export class ShortcutService {
  private handler: (() => void) | null = null
  private registered: string | null = null

  constructor(private readonly settings: SettingsStore) {}

  validate(payload: unknown): ShortcutValidateResult {
    if (
      typeof payload !== 'object' ||
      payload === null ||
      ((payload as Record<string, unknown>).scope !== 'toggleWindow' &&
        (payload as Record<string, unknown>).scope !== 'openSearch') ||
      typeof (payload as Record<string, unknown>).accelerator !== 'string'
    ) {
      throw new AppError('INVALID_ARG', '快捷键校验参数不合法')
    }
    const p = payload as { scope: ShortcutScope; accelerator: string }
    return validateAccelerator(p, this.settings.get().shortcuts)
  }

  /** 启动时注册当前设置里的系统级快捷键 */
  start(handler: () => void): boolean {
    this.handler = handler
    return this.register(this.settings.get().shortcuts.toggleWindow)
  }

  /** 设置为新组合时切换；失败恢复旧组合并返回 false（由调用方回滚设置并提示） */
  switchToggleWindow(nextAccelerator: string): boolean {
    const next = normalizeAccelerator(nextAccelerator)
    const prev = this.registered ?? this.settings.get().shortcuts.toggleWindow
    if (prev === next) return true
    this.unregisterCurrent()
    if (this.register(next)) return true
    this.register(prev)
    return false
  }

  private register(accel: string): boolean {
    if (!this.handler) return false
    try {
      const ok = globalShortcut.register(accel, () => {
        this.handler?.()
      })
      if (ok) this.registered = accel
      return ok
    } catch {
      return false
    }
  }

  private unregisterCurrent(): void {
    if (!this.registered) return
    try {
      globalShortcut.unregister(this.registered)
    } catch {
      // 忽略注销失败
    }
    this.registered = null
  }

  unregisterAll(): void {
    this.unregisterCurrent()
    try {
      globalShortcut.unregisterAll()
    } catch {
      // 忽略
    }
  }
}
