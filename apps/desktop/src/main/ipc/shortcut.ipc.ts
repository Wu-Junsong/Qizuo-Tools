import { CH, type ShortcutValidateResult } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { handleInvoke } from './guard'

export function registerShortcutIpc(): void {
  handleInvoke<ShortcutValidateResult>(CH.SHORTCUT_VALIDATE, (payload) => {
    return getRuntime().shortcuts.validate(payload)
  })
}
