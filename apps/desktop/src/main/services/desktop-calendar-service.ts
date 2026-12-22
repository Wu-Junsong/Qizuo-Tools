import { spawn, type ChildProcess } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, screen, type BrowserWindow } from 'electron'
import type { Logger } from '../shared/logger'
import type { WindowManager } from '../app/window-manager'

/** 日历卡片尺寸（DIP）与主屏工作区右下角留白 */
const WIDGET_WIDTH = 420
const WIDGET_HEIGHT = 620
const WORKAREA_MARGIN = 24
/** 校正脚本的临时文件名（写在系统临时目录） */
const PIN_SCRIPT_NAME = 'qizuo-desktop-calendar-keep.ps1'

/**
 * Z 序驻留脚本（零依赖 PowerShell，常驻进程）：
 * 让日历窗口始终紧贴桌面层（Progman）之上——即「所有普通窗口之下、图标之上」。
 *
 * 实现结论（踩坑记录）：SetParent 到 Progman/WorkerW + WS_CHILD 化后，
 * 合成 WM_NCHITTEST 返回 HTCLIENT 但真实鼠标点击无响应（Electron 子窗口输入失效），
 * 因此放弃子窗口化，改用顶层窗口 + 周期校正 Z 序：
 * GetWindow(progman, GW_HWNDPREV) = Progman 之上的第一个窗口；
 * 若它不是日历窗口，就 SetWindowPos 插到它之下（= 紧贴 Progman 之上）。
 * 用户点击日历会把它临时提到前台，最多 2 秒后被压回原层级（焦点不受影响，输入正常）。
 *
 * 退出码：2 窗口句柄失效（窗口已销毁，进程自然退出）；3 找不到 Progman；4 首次校正未达预期。
 * 注意：文件必须带 UTF-8 BOM——PowerShell 5.1 对无 BOM 的 .ps1 按 ANSI 解码，
 * 中文注释会变乱码甚至破坏语法。
 */
const PIN_SCRIPT = [
  '# 桌面日历 Z 序驻留：顶层窗口永远紧贴 Progman 之上（所有普通窗口之下、图标之上）',
  'param([string]$WidgetHwnd)',
  '',
  "$ErrorActionPreference = 'SilentlyContinue'",
  '',
  'Add-Type -TypeDefinition @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class QzCalendarKeep {',
  '    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string win);',
  '    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);',
  '    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);',
  '    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);',
  '}',
  '"@',
  '',
  '# 1) 校验传入的窗口句柄（十进制字符串）',
  '$hwnd = [IntPtr]::Zero',
  'try { $hwnd = [IntPtr][long]$WidgetHwnd } catch { }',
  'if ($hwnd -eq [IntPtr]::Zero -or -not [QzCalendarKeep]::IsWindow($hwnd)) { exit 2 }',
  '',
  '# 2) 桌面层锚点：Progman（未分裂态直接承载图标；分裂态 WorkerW 也在其上，不影响「贴桌底」目标）',
  // PowerShell 会把 $null 字符串参数按「空字符串」封送（FindWindow 变成匹配空标题），
  // 必须用 [NullString]::Value 才是真 NULL
  "$progman = [QzCalendarKeep]::FindWindow('Progman', [NullString]::Value)",
  'if ($progman -eq [IntPtr]::Zero) { exit 3 }',
  '',
  '# SWP_NOSIZE(0x1) | SWP_NOMOVE(0x2) | SWP_NOACTIVATE(0x10) | SWP_SHOWWINDOW(0x40)',
  '$flags = 0x53',
  '$first = $true',
  'while ($true) {',
  '    if (-not [QzCalendarKeep]::IsWindow($hwnd)) { exit 2 }',
  '    # GW_HWNDPREV(4)：Z 序中比 Progman 更靠顶的相邻窗口',
  '    $above = [QzCalendarKeep]::GetWindow($progman, 4)',
  '    if ($above -ne [IntPtr]::Zero -and $above -ne $hwnd) {',
  '        # 插到 $above 之下 = 紧贴 Progman 之上；NOACTIVATE 不抢焦点',
  '        [void][QzCalendarKeep]::SetWindowPos($hwnd, $above, 0, 0, 0, 0, $flags)',
  '    }',
  '    if ($first) {',
  '        $chk = [QzCalendarKeep]::GetWindow($progman, 4)',
  '        if ($chk -eq $hwnd) { Write-Output "zorder=above-desktop-ok" } else { Write-Output "zorder=unverified"; exit 4 }',
  '        $first = $false',
  '    }',
  '    Start-Sleep -Milliseconds 2000',
  '}'
].join('\r\n')

/**
 * 桌面日历服务：透明小组件窗口，层级钉在桌面图标层之上、所有普通窗口之下。
 *
 * 架构（踩坑记录结论）：SetParent 子窗口化方案在 Electron 上真实鼠标输入失效，
 * 因此窗口保持**顶层**（transparent:true，与截图覆盖窗同类，输入实测正常），
 * 由一个常驻 PowerShell 进程每 2 秒把窗口 Z 序校正到「紧贴 Progman 之上」。
 * 用户点击日历会临时提到前台，≤2 秒后自动压回（键盘焦点不受影响）。
 */
export class DesktopCalendarService {
  private win: BrowserWindow | null = null
  /** Z 序驻留进程（窗口销毁时其脚本会自然退出，应用退出时主动 kill） */
  private keeper: ChildProcess | null = null

  constructor(
    private readonly deps: {
      windows: WindowManager
      logger: Logger
    }
  ) {}

  /** 日历窗口当前是否可见（不存在 / 已销毁按隐藏算） */
  isVisible(): boolean {
    return this.win !== null && !this.win.isDestroyed() && this.win.isVisible()
  }

  /** 显示/隐藏切换：重复调用幂等（已存在窗口复用），返回切换后的可见状态 */
  toggle(): boolean {
    if (this.isVisible()) {
      this.hide()
      return false
    }
    this.show()
    return true
  }

  /** 隐藏日历窗口（驻留进程保留，重新显示自动回到贴桌层级） */
  hide(): void {
    if (this.win && !this.win.isDestroyed()) this.win.hide()
  }

  /** 应用退出收尾：停掉驻留进程并销毁窗口 */
  disposeOnQuit(): void {
    this.keeper?.kill()
    this.keeper = null
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
  }

  private show(): void {
    // 已有窗口（隐藏态）：重新显示即可，驻留进程会自动校正 Z 序
    if (this.win && !this.win.isDestroyed()) {
      this.win.show()
      return
    }
    // 位置 = 主屏工作区右下角（多显示器只支持主屏）
    const workArea = screen.getPrimaryDisplay().workArea
    const win = this.deps.windows.createDesktopWidgetWindow(
      {
        x: workArea.x + workArea.width - WIDGET_WIDTH - WORKAREA_MARGIN,
        y: workArea.y + workArea.height - WIDGET_HEIGHT - WORKAREA_MARGIN,
        width: WIDGET_WIDTH,
        height: WIDGET_HEIGHT
      },
      '/overlay/desktop-calendar'
    )
    this.win = win
    // closed 在 destroy() 后异步触发，此刻窗口所有属性（含 webContents）都会抛
    // "Object has been destroyed"——只能做引用比对，不能访问窗口成员
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })
    // Win+D「显示桌面」会把顶层窗口一起最小化；桌面挂件应像桌面元素一样保持可见，
    // 最小化时立即还原（无任务栏图标，不存在用户主动最小化的场景）
    win.on('minimize', () => {
      if (!win.isDestroyed()) win.restore()
    })
    // 窗口显示后再启动驻留进程（句柄对应的顶层窗口需已存在）
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return
      win.show()
      this.keepAboveDesktop(win)
    })
  }

  /** 启动 Z 序驻留进程：写脚本到临时目录后 spawn，诊断行进日志，不抛错 */
  private keepAboveDesktop(win: BrowserWindow): void {
    try {
      if (process.platform !== 'win32') {
        this.deps.logger.warn('calendar-pin-unsupported', '桌面钉扎仅支持 Windows，按普通窗口显示')
        return
      }
      const handle = win.getNativeWindowHandle()
      // x64：低 32 位 + 高 32 位 × 2^32（HWND 实际取值远小于 2^53，Number 精度足够）
      const hwnd = handle.readUInt32LE(0) + handle.readUInt32LE(4) * 2 ** 32
      const scriptPath = join(app.getPath('temp'), PIN_SCRIPT_NAME)
      // 必须 UTF-8 BOM：PowerShell 5.1 对无 BOM 的 .ps1 按 ANSI 解码，中文注释会乱码
      writeFileSync(scriptPath, `\uFEFF${PIN_SCRIPT}`, 'utf8')
      const child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-File',
          scriptPath,
          '-WidgetHwnd',
          String(hwnd)
        ],
        // windowsHide + -WindowStyle Hidden：控制台程序不闪黑框；stdout 接首次诊断行
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
      )
      this.keeper = child
      let detail = ''
      child.stdout?.on('data', (chunk: Buffer) => {
        detail += chunk.toString('utf8')
      })
      // close（而非 exit）：保证 stdout 诊断行读完
      child.on('close', (code) => {
        if (this.keeper === child) this.keeper = null
        const verify = detail.trim()
        if (code === 0 || code === 2) {
          // 0 = 首次校正通过后由窗口销毁结束（实际不会走到，窗口销毁走 exit 2 自退）
          this.deps.logger.info('calendar-pinned', { hwnd, verify })
        } else {
          // 校正失败不抛错：窗口退化为普通窗口（仍可显示/拖动/点击，只是层级不贴桌面）
          this.deps.logger.warn('calendar-pin-failed', { code, hwnd, verify })
        }
      })
      child.on('error', (err) => {
        this.deps.logger.warn('calendar-pin-spawn-failed', err)
      })
    } catch (err) {
      this.deps.logger.warn('calendar-pin-prepare-failed', err)
    }
  }
}
