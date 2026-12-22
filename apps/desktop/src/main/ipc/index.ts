import { registerAppIpc } from './app.ipc'
import { registerSettingsIpc } from './settings.ipc'
import { registerUsageIpc } from './usage.ipc'
import { registerShortcutIpc } from './shortcut.ipc'
import { registerPluginsIpc } from './plugins.ipc'
import { registerCapabilitiesIpc } from './capabilities.ipc'
import { registerWindowIpc } from './window.ipc'
import { registerMcpIpc } from './mcp.ipc'
import { registerScreenshotOverlayIpc } from './screenshot.ipc'
import { registerRecordIpc } from './record.ipc'
import { registerPermissionDialogIpc } from './permission.ipc'
import { registerCalendarIpc } from './calendar.ipc'

export function registerAllIpc(): void {
  registerAppIpc()
  registerSettingsIpc()
  registerUsageIpc()
  registerShortcutIpc()
  registerPluginsIpc()
  registerCapabilitiesIpc()
  registerWindowIpc()
  registerMcpIpc()
  registerScreenshotOverlayIpc()
  registerRecordIpc()
  registerPermissionDialogIpc()
  registerCalendarIpc()
}
