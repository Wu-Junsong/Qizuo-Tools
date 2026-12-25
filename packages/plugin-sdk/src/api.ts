import type { CapabilityRequest } from './capability'
import type { ImportResult, PluginDescriptor } from './manifest'
import type {
  McpServerConfig,
  McpServerState,
  McpStatus,
  McpToolInfo
} from './mcp'
import type {
  AppInfo,
  AuthRecord,
  OpenMode,
  PendingIntent,
  PermissionDialogPayload,
  PermissionRecord,
  SelfState,
  Settings,
  SettingsPatch,
  ShortcutValidatePayload,
  ShortcutValidateResult,
  UsageState,
  WindowState
} from './settings'
import type { CapabilityId, IpcCode, IpcResult, ToastKind } from './types'

export type { IpcCode, IpcResult }

/* ─── 屏幕录制（内置工具专用内部通道，不走能力权限模型） ─── */

/** 可录制源类型：screen = 显示器，window = 应用窗口 */
export type RecordSourceType = 'screen' | 'window'

/** desktopCapturer 源信息（带缩略图 dataURL） */
export interface RecordSourceInfo {
  id: string
  name: string
  /** 缩略图 dataURL（PNG） */
  thumbnail: string
  /** screen 类型源对应的显示器 id（desktopCapturer display_id） */
  displayId?: string
}

/** 区域选择框：覆盖层窗口内的 CSS 像素坐标，相对所选显示器原点（DIP） */
export interface RecordRegionRect {
  left: number
  top: number
  width: number
  height: number
}

/**
 * 区域选择结果：覆盖层所在显示器的屏幕源 + 框选矩形。
 * rect 是 DIP 坐标，喂给 MediaRecorder 前必须按「流实际分辨率 / 覆盖层内容尺寸」换算成物理像素
 * （devicePixelRatio 缩放与视频分辨率取整都可能引入偏差，不能直接用 scaleFactor 硬乘）。
 */
export interface RecordRegionSelection {
  sourceId: string
  rect: RecordRegionRect
  /** 覆盖层窗口内容尺寸（CSS 像素，≈ 显示器 DIP 尺寸），供 rect → 物理像素换算 */
  clientWidth: number
  clientHeight: number
  /** 显示器缩放系数（devicePixelRatio） */
  scaleFactor: number
  /** 该显示器原点的全局坐标（DIP），供录制边框定位 */
  displayX: number
  displayY: number
}

/** 默认目录里的录制文件条目 */
export interface RecordFileItem {
  /** 文件名（含扩展名） */
  name: string
  /** 绝对路径 */
  path: string
  /** 文件大小（字节） */
  size: number
  /** 修改时间（毫秒时间戳） */
  mtimeMs: number
}

/** 日程到点桌面提醒弹窗载荷（渲染层响铃时经 SHOW 传给主进程缓存） */
export interface CalendarReminderPayload {
  /** 出现日期键 YYYY-MM-DD（重复日程为今天） */
  dateKey: string
  /** 日程 id */
  id: string
  /** 标题文本 */
  text: string
  /** 开始时间 "HH:mm"（全天日程不会响铃，必有） */
  time: string
  /** 结束时间 "HH:mm"（缺省按 1 小时） */
  endTime?: string
  /** 补充说明 */
  desc?: string
}

/** preload 通过 contextBridge 暴露到 window.qizuo 的唯一受控 API（不含 ipcRenderer）。 */
export interface QizuoApi {
  readonly sdkVersion: string
  readonly app: {
    info(): Promise<IpcResult<AppInfo>>
    consumeNotice(id: string): Promise<IpcResult<boolean>>
    rendererReady(): Promise<IpcResult<{ pendingIntent: PendingIntent | null }>>
    openUserDataDir(): Promise<IpcResult<boolean>>
    showDbFile(): Promise<IpcResult<boolean>>
    openExternal(url: string): Promise<IpcResult<boolean>>
    resetToolData(pluginId: string): Promise<IpcResult<boolean>>
    resetAllToolData(): Promise<IpcResult<boolean>>
    uninstall(payload: { confirm: true }): Promise<IpcResult<boolean>>
    openGuide(): Promise<IpcResult<boolean>>
    openLogDir(): Promise<IpcResult<boolean>>
    exportDiagnostics(): Promise<IpcResult<{ filePath: string }>>
  }
  readonly settings: {
    get(): Promise<IpcResult<Settings>>
    patch(patch: SettingsPatch): Promise<IpcResult<Settings>>
    reset(): Promise<IpcResult<Settings>>
  }
  readonly usage: {
    get(): Promise<IpcResult<UsageState>>
    record(pluginId: string): Promise<IpcResult<UsageState>>
    rollback(pluginId: string): Promise<IpcResult<UsageState>>
    clearRecent(): Promise<IpcResult<UsageState>>
    toggleFavorite(pluginId: string): Promise<IpcResult<UsageState>>
  }
  readonly plugins: {
    list(): Promise<IpcResult<PluginDescriptor[]>>
    setEnabled(id: string, enabled: boolean): Promise<IpcResult<PluginDescriptor>>
    hasData(id: string): Promise<IpcResult<boolean>>
    platformSupported(id: string): Promise<IpcResult<boolean>>
    import(): Promise<IpcResult<ImportResult | null>>
    update(id: string): Promise<IpcResult<ImportResult | null>>
    remove(id: string, deleteData: boolean): Promise<IpcResult<boolean>>
    setTrusted(id: string, trusted: boolean): Promise<IpcResult<boolean>>
    revealFolder(id: string): Promise<IpcResult<boolean>>
  }
  readonly cap: {
    invoke(req: CapabilityRequest): Promise<IpcResult<unknown>>
  }
  /** 截图覆盖层专用：覆盖窗口渲染进程向宿主取本屏截图、提交框选/取色结果（主/工具窗口调用会被拒绝） */
  readonly overlay: {
    get(): Promise<IpcResult<{ dataUrl: string; mode: 'screenshot' | 'pick' } | null>>
    done(payload: { cancelled: boolean; dataUrl?: string; hex?: string }): Promise<IpcResult<boolean>>
  }
  /** 权限确认弹窗专用：permission 窗口渲染进程取弹窗内容、提交决策、按内容高度收窗（主/工具窗口调用会被拒绝） */
  readonly permission: {
    get(): Promise<IpcResult<PermissionDialogPayload | null>>
    answer(decision: 'allow' | 'deny'): Promise<IpcResult<boolean>>
    /** 内容渲染完成后上报卡片高度，主进程把窗口收紧到内容大小 */
    resize(height: number): Promise<IpcResult<boolean>>
    /** 按位移增量移动窗口（透明窗体上 -webkit-app-region 拖拽失效，走手动移动） */
    move(dx: number, dy: number): Promise<IpcResult<boolean>>
  }
  /** 屏幕录制专用内部通道（内置插件 View 用，不走能力权限模型） */
  readonly record: {
    /** 列出可录制源（screen = 显示器 / window = 应用窗口），带缩略图 dataURL */
    getSources(
      types: RecordSourceType[],
      thumbnailSize?: { width: number; height: number }
    ): Promise<IpcResult<RecordSourceInfo[]>>
    /**
     * 建立输出文件写入会话，返回 token 与实际输出路径。
     * 不传路径时落到默认目录（安装目录/Recordings，文件名 录屏-年月日-时分秒.webm）。
     */
    start(filePath?: string): Promise<IpcResult<{ token: string; filePath: string }>>
    /** 追加一个 base64 分块，返回本次写入字节数 */
    writeChunk(token: string, chunk: string): Promise<IpcResult<{ written: number }>>
    /** 收尾：关闭写入流并落盘，返回文件大小（字节） */
    stop(token: string): Promise<IpcResult<{ size: number }>>
    /** 取消录制：关闭并删除半成品文件 */
    abort(token: string): Promise<IpcResult<boolean>>
    /** 列出默认目录下的录制文件（按修改时间倒序） */
    list(): Promise<IpcResult<RecordFileItem[]>>
    /** 另存为：把默认目录里的录制复制到目标位置（保留原文件，目标存在时覆盖） */
    saveAs(from: string, to: string): Promise<IpcResult<{ size: number }>>
    /** 区域录制开始时显示选区边框（四条 2px 红色贴边条，鼠标穿透）；只需 rect 与显示器原点 */
    showFrame(selection: Pick<RecordRegionSelection, 'rect' | 'displayX' | 'displayY'>): Promise<IpcResult<boolean>>
    /** 隐藏选区边框（录制结束/取消时调用） */
    hideFrame(): Promise<IpcResult<boolean>>
    /** 发起区域选择覆盖窗（桌面快照背景 + 拖拽框选 + 确认/取消）；取消返回 null */
    pickRegion(): Promise<IpcResult<RecordRegionSelection | null>>
    /** 区域选择覆盖窗提交结果（仅覆盖窗可调，主/工具窗口调用会被守卫拒绝） */
    regionDone(payload: {
      cancelled: boolean
      rect?: RecordRegionRect
      clientWidth?: number
      clientHeight?: number
    }): Promise<IpcResult<boolean>>
  }
  /** 桌面日历：主窗口开关桌面小组件；日历窗口自身拖拽移动 */
  /** 吸附胶囊日历：主窗口开关胶囊；日历窗口自身拖拽移动与模式切换 */
  readonly calendar: {
    /** 切换日历胶囊显示/隐藏（主窗口调用），返回切换后的可见状态 */
    toggle(): Promise<IpcResult<boolean>>
    /** 查询胶囊当前状态（可见性 + 模式 + 吸附边） */
    state(): Promise<IpcResult<{ visible: boolean; mode: 'pill' | 'panel'; edge: 'left' | 'top' | 'right' }>>
    /** 按位移增量移动日历窗口并按左/上/右边缘就近吸附（仅日历窗口可调），返回吸附后落位 */
    move(
      dx: number,
      dy: number
    ): Promise<IpcResult<{ mode: 'pill' | 'panel'; edge: 'left' | 'top' | 'right' } | null>>
    /** 切换胶囊/面板模式（仅日历窗口可调），返回切换后落位 */
    mode(
      mode: 'pill' | 'panel'
    ): Promise<IpcResult<{ mode: 'pill' | 'panel'; edge: 'left' | 'top' | 'right' } | null>>
    /** 桌面日历附件：日程附件文件经主进程落到附件目录（渲染层无直接写盘能力） */
    readonly attachment: {
      /** 保存附件：写入 attachments/<itemId>/<name>，返回实际附件基目录（安装目录不可写时回退 userData） */
      save(itemId: string, name: string, data: Uint8Array): Promise<IpcResult<{ dir: string }>>
      /** 用系统默认程序打开附件 */
      open(itemId: string, name: string): Promise<IpcResult<boolean>>
      /** 删除附件文件（best-effort） */
      remove(itemId: string, name: string): Promise<IpcResult<boolean>>
    }
    /** 日程到点桌面提醒弹窗（独立置顶小窗口，非软件内弹窗） */
    readonly reminder: {
      /** 弹出桌面提醒窗（已有弹窗则更新内容）；跨窗口去重由渲染层 snooze 占位负责 */
      show(payload: CalendarReminderPayload): Promise<IpcResult<boolean>>
      /** 提醒弹窗窗口自身拉取当前提醒内容（主进程缓存最近一次 SHOW 的载荷） */
      get(): Promise<IpcResult<CalendarReminderPayload | null>>
      /** 提醒弹窗窗口自身关闭（仅弹窗窗口可调） */
      close(): Promise<IpcResult<boolean>>
    }
  }
  /** MCP：宿主服务状态、外部 MCP server 管理、已注册工具清单 */
  readonly mcp: {
    status(): Promise<IpcResult<McpStatus>>
    listTools(): Promise<IpcResult<McpToolInfo[]>>
    listServers(): Promise<IpcResult<McpServerState[]>>
    upsertServer(config: McpServerConfig): Promise<IpcResult<McpServerState[]>>
    removeServer(id: string): Promise<IpcResult<McpServerState[]>>
    testServer(id: string): Promise<IpcResult<McpServerState>>
  }
  readonly perm: {
    list(pluginId?: string): Promise<IpcResult<PermissionRecord[]>>
    revoke(pluginId: string, capability: CapabilityId): Promise<IpcResult<boolean>>
    records(): Promise<IpcResult<AuthRecord[]>>
  }
  readonly window: {
    openTool(pluginId: string, mode: OpenMode): Promise<IpcResult<{ windowId?: number }>>
    selfState(): Promise<IpcResult<SelfState>>
    minimize(): Promise<IpcResult<boolean>>
    toggleMaximize(): Promise<IpcResult<{ maximized: boolean }>>
    close(): Promise<IpcResult<boolean>>
    state(): Promise<IpcResult<WindowState>>
  }
  readonly shortcut: {
    validate(payload: ShortcutValidatePayload): Promise<IpcResult<ShortcutValidateResult>>
  }
  readonly on: {
    settingsChanged(cb: (settings: Settings) => void): () => void
    pluginsChanged(cb: (plugins: PluginDescriptor[]) => void): () => void
    soundPlay(cb: (payload: { kind: 'notify' }) => void): () => void
    searchOpen(cb: () => void): () => void
    navigate(cb: (payload: { to: string }) => void): () => void
    toast(cb: (payload: { message: string; kind?: ToastKind }) => void): () => void
    windowMaximized(cb: (maximized: boolean) => void): () => void
    /** 收藏/最近使用变更：任一窗口（含独立工具窗口）改动后由 main 广播给所有窗口 */
    usageChanged(cb: (usage: UsageState) => void): () => void
  }
}
