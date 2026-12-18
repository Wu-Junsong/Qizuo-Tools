import { onBeforeUnmount, onMounted } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

/** 输入框/文本域/contenteditable 内不抢占 Ctrl/Cmd+K */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  return target.isContentEditable
}

/** 判断键盘事件是否匹配 Electron accelerator 风格组合键（CommandOrControl 按平台映射） */
export function matchesAccelerator(event: KeyboardEvent, accelerator: string, platform: string): boolean {
  const isMacPlatform = platform === 'darwin'
  const parts = accelerator
    .split('+')
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
  if (parts.length === 0) return false
  const key = parts[parts.length - 1] ?? ''
  const mods = parts.slice(0, -1)
  let needCtrl = false
  let needMeta = false
  let needAlt = false
  let needShift = false
  for (const mod of mods) {
    switch (mod) {
      case 'CommandOrControl':
        if (isMacPlatform) needMeta = true
        else needCtrl = true
        break
      case 'Command':
      case 'Cmd':
        needMeta = true
        break
      case 'Control':
      case 'Ctrl':
        needCtrl = true
        break
      case 'Alt':
      case 'Option':
        needAlt = true
        break
      case 'Shift':
        needShift = true
        break
      default:
        return false
    }
  }
  if (
    event.ctrlKey !== needCtrl ||
    event.metaKey !== needMeta ||
    event.altKey !== needAlt ||
    event.shiftKey !== needShift
  ) {
    return false
  }
  const eventKey = event.key.toLowerCase()
  const targetKey = key.toLowerCase()
  if (eventKey === targetKey) return true
  if (targetKey.length === 1 && event.code.toLowerCase() === `key${targetKey}`) return true
  if (/^digit\d$/.test(targetKey) && event.code.toLowerCase() === targetKey) return true
  return false
}

/** 应用内快捷键：Ctrl/Cmd+K 打开搜索浮层（捕获阶段、忽略 IME 组合与重复、输入框内不抢占） */
export function useShortcut(): void {
  const ui = useUiStore()
  const settingsStore = useSettingsStore()
  const platform = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent) ? 'darwin' : 'win32'

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.repeat) return
    if (ui.standalone) return
    const accelerator = settingsStore.settings?.shortcuts.openSearch ?? 'CommandOrControl+K'
    if (!matchesAccelerator(event, accelerator, platform)) return
    if (isEditableTarget(event.target)) return
    event.preventDefault()
    if (ui.searchOpen) return
    ui.openSearch()
  }

  onMounted(() => window.addEventListener('keydown', onKeydown, true))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
}
