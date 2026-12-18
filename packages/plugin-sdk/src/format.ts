/** 快捷键文案映射：Windows 显示 Ctrl+Shift+Q，macOS 显示 ⌘⇧Q（R-43）。 */
export function formatAccelerator(accelerator: string, platform: string): string {
  const isMac = platform === 'darwin'
  const parts = accelerator
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  const mapped = parts.map((part) => {
    switch (part) {
      case 'CommandOrControl':
        return isMac ? '⌘' : 'Ctrl'
      case 'Command':
      case 'Cmd':
        return '⌘'
      case 'Control':
      case 'Ctrl':
        return isMac ? '⌃' : 'Ctrl'
      case 'Alt':
      case 'Option':
        return isMac ? '⌥' : 'Alt'
      case 'Shift':
        return isMac ? '⇧' : 'Shift'
      default:
        return part
    }
  })
  return isMac ? mapped.join('') : mapped.join('+')
}
