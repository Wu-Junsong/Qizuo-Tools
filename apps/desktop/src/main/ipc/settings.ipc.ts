import { CH, type Settings } from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { applySettingsPatch, applySettingsReset } from '../services/settings-actions'
import { handleInvoke } from './guard'

export function registerSettingsIpc(): void {
  handleInvoke<Settings>(CH.SETTINGS_GET, () => getRuntime().settings.get())

  handleInvoke<Settings>(CH.SETTINGS_PATCH, (payload) => applySettingsPatch(getRuntime(), payload))

  handleInvoke<Settings>(CH.SETTINGS_RESET, () => applySettingsReset(getRuntime()))
}
