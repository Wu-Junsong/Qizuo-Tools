import {
  AppError,
  DEFAULT_SHORTCUTS,
  MSG,
  type Settings,
  type SettingsPatch
} from '@qizuo/plugin-sdk'
import type { Runtime } from '../runtime'
import { validateSettingsPatch } from './settings-store'
import { validateAccelerator } from './shortcut-service'

/**
 * settings:patch 的副作用编排（白名单校验 → 快捷键校验 → OS 登录项同步 → 注册快捷键 → 落库）。
 * 任一步失败都回滚已执行的副作用，且不写入设置。
 */
export function applySettingsPatch(runtime: Runtime, rawPatch: unknown): Settings {
  const prev = runtime.settings.get()
  const candidate = validateSettingsPatch(prev, rawPatch)
  const patch = rawPatch as SettingsPatch

  const nextLaunch = candidate.launchAtLogin
  const launchChanged = nextLaunch !== prev.launchAtLogin
  const nextToggle = candidate.shortcuts.toggleWindow
  const shortcutChanged = nextToggle !== prev.shortcuts.toggleWindow

  if (shortcutChanged) {
    const check = validateAccelerator(
      { scope: 'toggleWindow', accelerator: nextToggle },
      candidate.shortcuts
    )
    if (!check.ok) {
      throw new AppError('VALIDATION_FAILED', check.message ?? MSG.SHORTCUT_TAKEN)
    }
  }

  if (launchChanged) {
    const ok = runtime.autostart.sync(nextLaunch)
    if (!ok) {
      throw new AppError('INTERNAL_ERROR', MSG.AUTOSTART_FAILED)
    }
  }

  if (shortcutChanged) {
    const ok = runtime.shortcuts.switchToggleWindow(nextToggle)
    if (!ok) {
      if (launchChanged) runtime.autostart.sync(prev.launchAtLogin)
      throw new AppError('VALIDATION_FAILED', MSG.SHORTCUT_TAKEN)
    }
  }

  try {
    const saved = runtime.settings.patch(patch)
    if (launchChanged && saved.launchAtLogin) {
      runtime.windows.sendToast(MSG.AUTOSTART_ON, 'success')
    }
    return saved
  } catch (err) {
    if (shortcutChanged) runtime.shortcuts.switchToggleWindow(prev.shortcuts.toggleWindow)
    if (launchChanged) runtime.autostart.sync(prev.launchAtLogin)
    throw err
  }
}

/** settings:reset：关掉 OS 登录项、重新注册默认快捷键、恢复默认设置（不删工具数据） */
export function applySettingsReset(runtime: Runtime): Settings {
  const prev = runtime.settings.get()
  if (prev.launchAtLogin) runtime.autostart.sync(false)
  if (prev.shortcuts.toggleWindow !== DEFAULT_SHORTCUTS.toggleWindow) {
    runtime.shortcuts.switchToggleWindow(DEFAULT_SHORTCUTS.toggleWindow)
  }
  return runtime.settings.reset()
}
