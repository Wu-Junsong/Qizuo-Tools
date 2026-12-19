import { Menu, app, BrowserWindow, type MenuItemConstructorOptions } from 'electron'

export interface AppMenuDeps {
  showSettings(): void
  openGuide(): void
}

/** macOS 标准应用菜单（编辑/窗口/帮助）；Windows 隐藏菜单栏。 */
export function installAppMenu(deps: AppMenuDeps): void {
  if (process.platform !== 'darwin') {
    // 开发模式保留一个「视图」菜单：Ctrl+Shift+I / F12 打开 DevTools（菜单栏虽隐藏，快捷键仍生效）
    if (!app.isPackaged) {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: '视图',
            submenu: [
              { role: 'reload' },
              { role: 'forceReload' },
              { role: 'toggleDevTools' },
              { type: 'separator' },
              {
                label: '开发者工具（F12）',
                accelerator: 'F12',
                click: (_item, win) => {
                  const wc = win instanceof BrowserWindow ? win.webContents : undefined
                  wc?.toggleDevTools()
                }
              }
            ]
          }
        ])
      )
      return
    }
    Menu.setApplicationMenu(null)
    return
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Qizuo 工具箱',
      submenu: [
        { role: 'about', label: '关于 Qizuo 工具箱' },
        { type: 'separator' },
        { label: '设置…', accelerator: 'Command+,', click: () => deps.showSettings() },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 Qizuo 工具箱' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出 Qizuo 工具箱' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { type: 'separator' },
        { role: 'front', label: '前置全部窗口' }
      ]
    },
    {
      role: 'help',
      label: '帮助',
      submenu: [{ label: '插件开发指南', click: () => deps.openGuide() }]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
