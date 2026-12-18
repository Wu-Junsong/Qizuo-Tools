import { formatAccelerator } from '@qizuo/plugin-sdk'

let platform: 'win32' | 'darwin' =
  typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent) ? 'darwin' : 'win32'

export function setPlatform(next: 'win32' | 'darwin'): void {
  platform = next
}

export function currentPlatform(): 'win32' | 'darwin' {
  return platform
}

export function isMac(): boolean {
  return platform === 'darwin'
}

export function formatShortcut(accelerator: string): string {
  return formatAccelerator(accelerator, platform)
}
