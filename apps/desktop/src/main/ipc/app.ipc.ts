import { app, shell } from 'electron'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  AppError,
  CH,
  MSG,
  PLUGIN_ID_PATTERN,
  formatAccelerator,
  type AppInfo,
  type PendingIntent
} from '@qizuo/plugin-sdk'
import { getRuntime } from '../runtime'
import { guidePath, logsDir } from '../shared/paths'
import { handleInvoke, isRecord } from './guard'

export function registerAppIpc(): void {
  handleInvoke<AppInfo>(CH.APP_INFO, () => {
    const rt = getRuntime()
    const s = rt.settings.get()
    return {
      name: 'Qizuo 工具箱',
      version: app.getVersion(),
      platform: process.platform === 'darwin' ? 'darwin' : 'win32',
      isPackaged: app.isPackaged,
      userDataDir: rt.userDataDir,
      dbPath: rt.dbPath,
      shortcutLabels: {
        toggleWindow: formatAccelerator(s.shortcuts.toggleWindow, process.platform),
        openSearch: formatAccelerator(s.shortcuts.openSearch, process.platform)
      },
      notices: rt.notices.list(),
      lastRunVersion: s.lastRunVersion,
      locale: app.getLocale()
    }
  })

  handleInvoke<boolean>(CH.APP_CONSUME_NOTICE, (payload) => {
    if (!isRecord(payload) || typeof payload.id !== 'string') {
      throw new AppError('INVALID_ARG', '缺少提示 ID')
    }
    return getRuntime().notices.consume(payload.id)
  })

  handleInvoke<{ pendingIntent: PendingIntent | null }>(CH.APP_RENDERER_READY, () => {
    const rt = getRuntime()
    rt.windows.markRendererReady()
    return { pendingIntent: rt.windows.takePendingIntent() }
  })

  handleInvoke<boolean>(CH.APP_OPEN_USER_DATA_DIR, async () => {
    const rt = getRuntime()
    const error = await shell.openPath(rt.userDataDir)
    if (error) throw new AppError('INTERNAL_ERROR', '无法打开数据目录')
    return true
  })

  handleInvoke<boolean>(CH.APP_SHOW_DB_FILE, () => {
    const rt = getRuntime()
    shell.showItemInFolder(rt.dbPath)
    return true
  })

  handleInvoke<boolean>(CH.APP_OPEN_EXTERNAL, async (payload) => {
    if (typeof payload !== 'string') throw new AppError('INVALID_ARG', '链接必须是字符串')
    let parsed: URL
    try {
      parsed = new URL(payload)
    } catch {
      throw new AppError('INVALID_ARG', '链接格式不正确')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError('PERMISSION_DENIED', '仅支持打开 http/https 链接')
    }
    await shell.openExternal(parsed.toString())
    return true
  })

  handleInvoke<boolean>(CH.APP_RESET_TOOL_DATA, (payload, meta) => {
    if (!isRecord(payload) || typeof payload.pluginId !== 'string' || !PLUGIN_ID_PATTERN.test(payload.pluginId)) {
      throw new AppError('INVALID_ARG', '插件 ID 不合法')
    }
    // 独立工具窗口只允许清空窗口绑定的那个工具的数据（宿主菜单“清空此工具数据”）
    if (meta.kind === 'tool' && payload.pluginId !== meta.pluginId) {
      throw new AppError('PERMISSION_DENIED', '只能清空当前工具的数据')
    }
    const rt = getRuntime()
    rt.storage.clear(payload.pluginId)
    // 兼容历史 data/<id>/ 目录（v1.2 已取消，如存在一并清理）
    const legacy = join(rt.userDataDir, 'data', payload.pluginId)
    try {
      rmSync(legacy, { recursive: true, force: true })
    } catch {
      // 忽略
    }
    return true
  })

  handleInvoke<boolean>(CH.APP_RESET_ALL_TOOL_DATA, () => {
    const rt = getRuntime()
    rt.storage.clearAll()
    try {
      rmSync(join(rt.userDataDir, 'data'), { recursive: true, force: true })
    } catch {
      // 忽略
    }
    return true
  })

  handleInvoke<boolean>(CH.APP_UNINSTALL, (payload) => {
    if (!isRecord(payload) || payload.confirm !== true) {
      throw new AppError('INVALID_ARG', MSG.UNINSTALL_CONFIRM_REQUIRED)
    }
    if (!app.isPackaged) {
      throw new AppError('VALIDATION_FAILED', MSG.UNINSTALL_DEV)
    }
    // 阶段 4（T-4.05）接入 uninstall-service：关闭全部窗口 → 清自启 → 调平台卸载器 → 退出
    throw new AppError('PLATFORM_UNSUPPORTED', '当前版本暂未启用一键卸载，敬请期待')
  })

  handleInvoke<boolean>(CH.APP_OPEN_GUIDE, async () => {
    const target = guidePath()
    try {
      const error = await shell.openPath(target)
      if (error) throw new AppError('NOT_FOUND', MSG.GUIDE_NOT_FOUND)
      return true
    } catch (err) {
      if (err instanceof AppError) throw err
      throw new AppError('NOT_FOUND', MSG.GUIDE_NOT_FOUND)
    }
  })

  handleInvoke<boolean>(CH.APP_OPEN_LOG_DIR, async () => {
    const rt = getRuntime()
    const dir = logsDir(rt.userDataDir)
    mkdirSync(dir, { recursive: true })
    const error = await shell.openPath(dir)
    if (error) throw new AppError('INTERNAL_ERROR', '无法打开日志目录')
    return true
  })

  handleInvoke<{ filePath: string }>(CH.APP_EXPORT_DIAGNOSTICS, async () => {
    const rt = getRuntime()
    // 延迟导入，避免启动时加载不需要的模块
    const { dialog } = await import('electron')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const result = await dialog.showSaveDialog({
      title: '导出诊断信息',
      defaultPath: `Qizuo-diagnostics-${stamp}.txt`
    })
    if (result.canceled || !result.filePath) return { filePath: '' }
    const counts = {
      settings: (rt.db.prepare('SELECT COUNT(*) AS c FROM settings').get() as { c: number }).c,
      plugins: rt.pluginsRepo.list().length,
      permissions: rt.permissionsRepo.countAll(),
      usage: (rt.db.prepare('SELECT COUNT(*) AS c FROM usage').get() as { c: number }).c,
      pluginKv: (rt.db.prepare('SELECT COUNT(*) AS c FROM plugin_kv').get() as { c: number }).c,
      authRecords: rt.authRecordsRepo.countAll()
    }
    const s = rt.settings.get()
    let logTail = ''
    try {
      const lines = readFileSync(join(logsDir(rt.userDataDir), 'main.log'), 'utf8').split(/\r?\n/)
      logTail = lines.slice(-500).join('\n')
    } catch {
      logTail = '（暂无日志）'
    }
    const home = app.getPath('home')
    const sanitize = (text: string): string => (home ? text.split(home).join('<HOME>') : text)
    const content = sanitize(
      [
        'Qizuo 工具箱 诊断信息',
        `版本: ${app.getVersion()}`,
        `平台: ${process.platform} ${process.arch}`,
        `是否打包: ${app.isPackaged}`,
        `主题: ${s.theme}`,
        `基础设置: 自启=${s.launchAtLogin} 关闭到托盘=${s.closeToTray} 通知=${s.notificationsEnabled} 提示音=${s.soundEnabled}`,
        `表计数: ${JSON.stringify(counts)}`,
        '',
        '--- 最近日志（最多 500 行）---',
        logTail
      ].join('\n')
    )
    const { writeFileSync } = await import('node:fs')
    writeFileSync(result.filePath, content, 'utf8')
    return { filePath: result.filePath }
  })
}
