/**
 * IIS 管理的纯函数层：功能清单 / PowerShell 脚本构建 / 输出解析。
 *
 * 脚本全部走 Windows PowerShell 5.1（系统自带，无需安装 IISAdministration），
 * 经主进程的 `-EncodedCommand` 通道执行（非管理员自动 UAC 提权）。
 * 所有脚本输出统一 JSON 信封 `{ ok, error, data }`，由 parseIisEnvelope 解析。
 *
 * 脚本防注入约定：
 * - 功能 ID 只能取自 IIS_FEATURE_OPTIONS 白名单；
 * - 应用池名称经 isValidIisPoolName 校验（禁引号 / 换行 / 控制字符）；
 * - 编辑字段值全部来自固定枚举（IIS_RUNTIME_VERSIONS 等），用户名经名称校验。
 */

/* ----------------------------- 功能组件清单 ----------------------------- */

export interface IisFeatureOption {
  /** DISM 功能名（如 IIS-StaticContent） */
  id: string
  /** 中文显示名 */
  label: string
  /** 分组（核心 / ASP.NET / 管理） */
  group: string
}

/** 本插件支持查看 / 部署的 IIS 功能组件（客户端 Windows 10 / 11 命名） */
export const IIS_FEATURE_OPTIONS: readonly IisFeatureOption[] = [
  { id: 'IIS-WebServerRole', label: 'Web 服务器角色（IIS）', group: '核心' },
  { id: 'IIS-WebServer', label: 'Web 服务器', group: '核心' },
  { id: 'IIS-CommonHttpFeatures', label: '常见 HTTP 功能', group: '核心' },
  { id: 'IIS-StaticContent', label: '静态内容', group: '核心' },
  { id: 'IIS-DefaultDocument', label: '默认文档', group: '核心' },
  { id: 'IIS-HttpErrors', label: 'HTTP 错误页', group: '核心' },
  { id: 'IIS-HttpLogging', label: 'HTTP 日志', group: '核心' },
  { id: 'IIS-RequestFiltering', label: '请求筛选（安全）', group: '核心' },
  { id: 'IIS-WindowsAuthentication', label: 'Windows 身份验证', group: '核心' },
  { id: 'IIS-HttpCompressionStatic', label: '静态内容压缩', group: '核心' },
  { id: 'IIS-ApplicationDevelopment', label: '应用程序开发', group: 'ASP.NET' },
  { id: 'IIS-ISAPIExtensions', label: 'ISAPI 扩展', group: 'ASP.NET' },
  { id: 'IIS-ISAPIFilter', label: 'ISAPI 筛选器', group: 'ASP.NET' },
  { id: 'IIS-NetFxExtensibility45', label: '.NET 扩展性 4.5+', group: 'ASP.NET' },
  { id: 'IIS-ASPNET45', label: 'ASP.NET 4.5+', group: 'ASP.NET' },
  { id: 'IIS-HttpCompressionDynamic', label: '动态内容压缩', group: 'ASP.NET' },
  { id: 'IIS-RequestMonitor', label: '请求监视', group: 'ASP.NET' },
  { id: 'IIS-WebServerManagementTools', label: '管理工具', group: '管理' },
  { id: 'IIS-ManagementConsole', label: 'IIS 管理控制台', group: '管理' },
  { id: 'IIS-ManagementScriptingTools', label: '管理脚本工具', group: '管理' }
]

const FEATURE_ID_SET = new Set(IIS_FEATURE_OPTIONS.map((f) => f.id))

/** 部署预设 */
export const IIS_PRESETS = {
  core: {
    label: '核心（静态站点）',
    features: [
      'IIS-WebServerRole',
      'IIS-WebServer',
      'IIS-CommonHttpFeatures',
      'IIS-StaticContent',
      'IIS-DefaultDocument',
      'IIS-HttpErrors',
      'IIS-HttpLogging',
      'IIS-RequestFiltering',
      'IIS-WindowsAuthentication',
      'IIS-HttpCompressionStatic',
      'IIS-WebServerManagementTools',
      'IIS-ManagementConsole'
    ] as string[]
  },
  aspnet: {
    label: 'ASP.NET（.NET Framework 4.x）',
    features: [
      'IIS-WebServerRole',
      'IIS-WebServer',
      'IIS-CommonHttpFeatures',
      'IIS-StaticContent',
      'IIS-DefaultDocument',
      'IIS-HttpErrors',
      'IIS-HttpLogging',
      'IIS-RequestFiltering',
      'IIS-WindowsAuthentication',
      'IIS-HttpCompressionStatic',
      'IIS-HttpCompressionDynamic',
      'IIS-ApplicationDevelopment',
      'IIS-ISAPIExtensions',
      'IIS-ISAPIFilter',
      'IIS-NetFxExtensibility45',
      'IIS-ASPNET45',
      'IIS-RequestMonitor',
      'IIS-WebServerManagementTools',
      'IIS-ManagementConsole',
      'IIS-ManagementScriptingTools'
    ] as string[]
  }
} as const

export type IisPresetKey = keyof typeof IIS_PRESETS

/** 校验功能 ID 是否在白名单内（部署 / 卸载脚本构建前必须先过这一关） */
export function isKnownFeatureId(id: string): boolean {
  return FEATURE_ID_SET.has(id)
}

/* ----------------------------- 名称校验与转义 ----------------------------- */

/** 应用池名称上限（IIS 本身约 64 字符） */
export const IIS_POOL_NAME_MAX = 64

/**
 * 应用池名称合法性：非空、不超过 64 字符、不含引号 / 换行等控制字符、首尾无空白。
 * （名称会拼进 PowerShell 单引号路径，禁掉引号从源头杜绝注入）
 */
export function isValidIisPoolName(name: string): boolean {
  if (typeof name !== 'string') return false
  if (name.length === 0 || name.length > IIS_POOL_NAME_MAX) return false
  if (name !== name.trim()) return false
  for (const ch of name) {
    const code = ch.charCodeAt(0)
    if (code < 32) return false
    if (ch === "'" || ch === '"' || ch === '`') return false
  }
  return true
}

/* ----------------------------- 应用池编辑选项 ----------------------------- */

/** CLR 版本（空串 = 无托管代码） */
export const IIS_RUNTIME_VERSIONS = ['v4.0', 'v2.0', ''] as const
/** 管道模式 */
export const IIS_PIPELINE_MODES = ['Integrated', 'Classic'] as const
/** 标识类型 */
export const IIS_IDENTITY_TYPES = [
  'ApplicationPoolIdentity',
  'LocalSystem',
  'LocalService',
  'NetworkService',
  'SpecificUser'
] as const

export type IisRuntimeVersion = (typeof IIS_RUNTIME_VERSIONS)[number]
export type IisPipelineMode = (typeof IIS_PIPELINE_MODES)[number]
export type IisIdentityType = (typeof IIS_IDENTITY_TYPES)[number]

export function isRuntimeVersion(v: unknown): v is IisRuntimeVersion {
  return (IIS_RUNTIME_VERSIONS as readonly unknown[]).includes(v)
}
export function isPipelineMode(v: unknown): v is IisPipelineMode {
  return (IIS_PIPELINE_MODES as readonly unknown[]).includes(v)
}
export function isIdentityType(v: unknown): v is IisIdentityType {
  return (IIS_IDENTITY_TYPES as readonly unknown[]).includes(v)
}

export interface IisPoolPatch {
  runtimeVersion?: IisRuntimeVersion
  pipelineMode?: IisPipelineMode
  identityType?: IisIdentityType
  /** identityType 为 SpecificUser 时必填 */
  userName?: string
  /** identityType 为 SpecificUser 时可填（可空密码） */
  password?: string
  enable32Bit?: boolean
  autoStart?: boolean
}

/** 校验编辑补丁，返回错误信息；null 表示合法 */
export function validatePoolPatch(patch: IisPoolPatch): string | null {
  if (patch.runtimeVersion !== undefined && !isRuntimeVersion(patch.runtimeVersion)) {
    return 'CLR 版本不合法'
  }
  if (patch.pipelineMode !== undefined && !isPipelineMode(patch.pipelineMode)) {
    return '管道模式不合法'
  }
  if (patch.identityType !== undefined && !isIdentityType(patch.identityType)) {
    return '标识类型不合法'
  }
  if (patch.identityType === 'SpecificUser') {
    const user = patch.userName ?? ''
    if (!user) return '自定义账户需要填写用户名'
    if (!isValidIisPoolName(user) || user.includes('\\') === false) {
      // 允许 DOMAIN\user 形式；至少要有反斜杠
      return '用户名需为 DOMAIN\\user 形式'
    }
  }
  if (patch.password !== undefined && /["'\r\n]/.test(patch.password)) {
    return '密码不能包含引号或换行'
  }
  return null
}

/* ----------------------------- 结果类型 ----------------------------- */

export interface IisStatus {
  installed: boolean
  version: string
  installPath: string
  /** W3SVC 服务状态：Running / Stopped / NotInstalled … */
  w3svc: string
  /** WAS 服务状态 */
  was: string
  /** 当前宿主是否以管理员身份运行 */
  isAdmin: boolean
}

export interface IisAppPool {
  name: string
  /** Started / Stopped / Starting / Stopping / Unknown */
  state: string
  /** v4.0 / v2.0 / ''（无托管代码） */
  runtimeVersion: string
  /** Integrated / Classic */
  pipelineMode: string
  identityType: string
  userName: string
  enable32Bit: boolean
  autoStart: boolean
}

export interface IisGlobalModule {
  name: string
  image: string
  preCondition: string
}

export interface IisSite {
  name: string
  /** Started / Stopped / Unknown */
  state: string
  physicalPath: string
  appPool: string
  /** 绑定信息，如 ['*:8080:', 'localhost:80:/']（host:port:path） */
  bindings: string[]
}

export interface IisFeatureState {
  id: string
  /** Enabled / Disabled / DisabledWithPayloadRemoved / Unknown */
  state: string
}

export interface IisQueryData {
  pools: IisAppPool[]
  modules: IisGlobalModule[]
  features: IisFeatureState[]
  sites: IisSite[]
}

export interface IisEnvelope<T = unknown> {
  ok: boolean
  error: string
  data: T
}

/* ----------------------------- 脚本构建 ----------------------------- */

/** 所有脚本的公共骨架：设置输出编码 → 初始化信封 → 语句 → 输出 JSON */
function wrapScript(statements: readonly string[], dataInit: string): string {
  return [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    "$ErrorActionPreference = 'Continue'",
    '$ok = $true',
    "$err = ''",
    `$data = ${dataInit}`,
    ...statements,
    '@{ ok = $ok; error = $err; data = $data } | ConvertTo-Json -Depth 8'
  ].join('\n')
}

/** 本机 IIS 状态（读注册表与服务，不需要管理员） */
export function buildIisStatusScript(): string {
  return wrapScript(
    [
      'try {',
      "  $k = Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\InetStp' -ErrorAction SilentlyContinue",
      '  if ($k) { $data.installed = $true; $data.version = [string]$k.VersionString; $data.installPath = [string]$k.InstallPath }',
      '  $svc = Get-Service -Name W3SVC -ErrorAction SilentlyContinue',
      "  if ($svc) { $data.w3svc = [string]$svc.Status } else { $data.w3svc = 'NotInstalled' }",
      '  $was = Get-Service -Name WAS -ErrorAction SilentlyContinue',
      "  if ($was) { $data.was = [string]$was.Status } else { $data.was = 'NotInstalled' }",
      '  $data.isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
      "} catch { $ok = $false; $err = [string]$_.Exception.Message }"
    ],
    "@{ installed = $false; version = ''; installPath = ''; w3svc = 'Unknown'; was = 'Unknown'; isAdmin = $false }"
  )
}

/**
 * 综合查询（需要管理员）：站点 + 应用池 + 全局模块 + IIS 功能组件状态，一次调用拿全。
 * （每条查询都要过一次 UAC，合并成一次把弹窗次数降到最低）
 */
export function buildIisQueryScript(): string {
  return wrapScript(
    [
      'try {',
      '  Import-Module WebAdministration -ErrorAction Stop',
      '  $data.sites = @(Get-Website | ForEach-Object {',
      '    $bindings = @()',
      '    try { $bindings = @($_.bindings.Collection | ForEach-Object { [string]$_.bindingInformation }) } catch {}',
      '    [PSCustomObject]@{',
      '      name = [string]$_.name',
      '      state = [string]$_.state',
      '      physicalPath = [string]$_.physicalPath',
      '      appPool = [string]$_.applicationPool',
      '      bindings = $bindings',
      '    }',
      '  })',
      '  $data.pools = @(Get-ChildItem \'IIS:\\AppPools\' | ForEach-Object {',
      '    $p = $_',
      "    $st = 'Unknown'",
      '    try { $st = [string](Get-WebAppPoolState -Name $p.Name).Value } catch { $st = \'Unknown\' }',
      '    $pm = $p.processModel',
      '    [PSCustomObject]@{',
      '      name = [string]$p.Name',
      '      state = $st',
      '      runtimeVersion = [string]$p.managedRuntimeVersion',
      '      pipelineMode = [string]$p.managedPipelineMode',
      '      identityType = [string]$pm.identityType',
      '      userName = [string]$pm.userName',
      '      enable32Bit = [bool]$pm.enable32BitAppOnWin64',
      '      autoStart = [bool]$p.autoStart',
      '    }',
      '  })',
      '  $data.modules = @(Get-WebGlobalModule | ForEach-Object {',
      '    [PSCustomObject]@{ name = [string]$_.name; image = [string]$_.image; preCondition = [string]$_.preCondition }',
      '  })',
      "  $data.features = @(Get-WindowsOptionalFeature -Online -ErrorAction Stop | Where-Object { $_.FeatureName -like 'IIS-*' } | ForEach-Object {",
      '    [PSCustomObject]@{ id = [string]$_.FeatureName; state = [string]$_.State }',
      '  })',
      "} catch { $ok = $false; $err = [string]$_.Exception.Message }"
    ],
    '@{ sites = @(); pools = @(); modules = @(); features = @() }'
  )
}

/** 部署功能组件（需要管理员；-All 自动补齐依赖；完成后尝试启动 W3SVC） */
export function buildIisDeployScript(featureIds: readonly string[]): string {
  const ids = featureIds.map((id) => `'${id}'`).join(',')
  return wrapScript(
    [
      'try {',
      `  foreach ($f in @(${ids})) {`,
      '    try {',
      '      $res = Enable-WindowsOptionalFeature -Online -FeatureName $f -All -NoRestart -ErrorAction Stop',
      '      $rn = $false',
      '      if ($res -and $res.RestartNeeded) { $rn = $true }',
      "      $data.results += [PSCustomObject]@{ feature = [string]$f; ok = $true; restartNeeded = $rn; detail = '' }",
      '      if ($rn) { $data.restartNeeded = $true }',
      '    } catch {',
      '      $data.results += [PSCustomObject]@{ feature = [string]$f; ok = $false; restartNeeded = $false; detail = [string]$_.Exception.Message }',
      '    }',
      '  }',
      '  try {',
      '    $svc = Get-Service -Name W3SVC -ErrorAction SilentlyContinue',
      "    if ($svc -and $svc.Status -ne 'Running') { Start-Service -Name W3SVC -ErrorAction SilentlyContinue }",
      '  } catch {}',
      "} catch { $ok = $false; $err = [string]$_.Exception.Message }"
    ],
    '@{ results = @(); restartNeeded = $false }'
  )
}

/** 卸载 IIS（需要管理员；禁用 WebServerRole 会级联移除全部子组件） */
export function buildIisUninstallScript(): string {
  return wrapScript(
    [
      'try {',
      "  $res = Disable-WindowsOptionalFeature -Online -FeatureName 'IIS-WebServerRole' -NoRestart -ErrorAction Stop",
      '  if ($res -and $res.RestartNeeded) { $data.restartNeeded = $true }',
      "} catch { $ok = $false; $err = [string]$_.Exception.Message }"
    ],
    '@{ restartNeeded = $false }'
  )
}

/** 编辑应用池基础设置（需要管理员） */
export function buildIisPoolEditScript(name: string, patch: IisPoolPatch): string {
  return buildPoolScript(name, patch, false)
}

/** 新建应用池并应用基础设置（需要管理员） */
export function buildIisPoolCreateScript(name: string, patch: IisPoolPatch): string {
  return buildPoolScript(name, patch, true)
}

function buildPoolScript(name: string, patch: IisPoolPatch, create: boolean): string {
  if (!isValidIisPoolName(name)) {
    throw new Error(`应用池名称不合法：${name}`)
  }
  const patchError = validatePoolPatch(patch)
  if (patchError) {
    throw new Error(patchError)
  }
  const path = `'IIS:\\AppPools\\${name}'`
  const pmPath = `'IIS:\\AppPools\\${name}\\processModel'`
  const setters: string[] = []
  if (patch.runtimeVersion !== undefined) {
    setters.push(
      `try { Set-ItemProperty -Path ${path} -Name managedRuntimeVersion -Value '${patch.runtimeVersion}' -ErrorAction Stop; $data.applied += 'runtimeVersion' } catch { $data.errors += [string]$_.Exception.Message }`
    )
  }
  if (patch.pipelineMode !== undefined) {
    setters.push(
      `try { Set-ItemProperty -Path ${path} -Name managedPipelineMode -Value '${patch.pipelineMode}' -ErrorAction Stop; $data.applied += 'pipelineMode' } catch { $data.errors += [string]$_.Exception.Message }`
    )
  }
  if (patch.identityType !== undefined) {
    setters.push(
      `try { Set-ItemProperty -Path ${pmPath} -Name identityType -Value '${patch.identityType}' -ErrorAction Stop; $data.applied += 'identityType' } catch { $data.errors += [string]$_.Exception.Message }`
    )
  }
  if (patch.identityType === 'SpecificUser') {
    setters.push(
      `try { Set-ItemProperty -Path ${pmPath} -Name userName -Value '${patch.userName ?? ''}' -ErrorAction Stop; $data.applied += 'userName' } catch { $data.errors += [string]$_.Exception.Message }`
    )
    if (patch.password !== undefined && patch.password.length > 0) {
      setters.push(
        `try { Set-ItemProperty -Path ${pmPath} -Name password -Value '${patch.password}' -ErrorAction Stop; $data.applied += 'password' } catch { $data.errors += [string]$_.Exception.Message }`
      )
    }
  }
  if (patch.enable32Bit !== undefined) {
    setters.push(
      `try { Set-ItemProperty -Path ${path} -Name enable32BitAppOnWin64 -Value $${patch.enable32Bit ? 'true' : 'false'} -ErrorAction Stop; $data.applied += 'enable32Bit' } catch { $data.errors += [string]$_.Exception.Message }`
    )
  }
  if (patch.autoStart !== undefined) {
    setters.push(
      `try { Set-ItemProperty -Path ${path} -Name autoStart -Value $${patch.autoStart ? 'true' : 'false'} -ErrorAction Stop; $data.applied += 'autoStart' } catch { $data.errors += [string]$_.Exception.Message }`
    )
  }
  const statements: string[] = []
  if (create) {
    statements.push('$created = $true')
    statements.push(`try { New-WebAppPool -Name '${name}' -ErrorAction Stop | Out-Null } catch { $ok = $false; $err = [string]$_.Exception.Message; $created = $false }`)
    statements.push('if ($created) {')
    for (const s of setters) statements.push(`  ${s}`)
    statements.push('}')
  } else {
    statements.push(...setters)
  }
  return wrapScript(statements, '@{ applied = @(); errors = @() }')
}

export type IisPoolAction = 'start' | 'stop' | 'recycle' | 'delete'

const POOL_ACTION_CMDS: Record<IisPoolAction, string> = {
  start: 'Start-WebAppPool',
  stop: 'Stop-WebAppPool',
  recycle: 'Restart-WebAppPool',
  delete: 'Remove-WebAppPool'
}

/** 应用池操作：启动 / 停止 / 回收 / 删除（需要管理员） */
export function buildIisPoolActionScript(name: string, action: IisPoolAction): string {
  if (!isValidIisPoolName(name)) {
    throw new Error(`应用池名称不合法：${name}`)
  }
  const cmd = POOL_ACTION_CMDS[action]
  if (!cmd) {
    throw new Error(`未知应用池操作：${action}`)
  }
  return wrapScript(
    [
      `try { ${cmd} -Name '${name}' -ErrorAction Stop } catch { $ok = $false; $err = [string]$_.Exception.Message }`
    ],
    `@{ action = '${action}'; name = '${name}' }`
  )
}

/* ----------------------------- 网站项目（站点部署 / 卸载） ----------------------------- */

/** 站点名称 / 物理路径长度上限 */
export const IIS_SITE_NAME_MAX = 64
export const IIS_PATH_MAX = 260

/** 站点名称合法性（与应用池同名规则：禁引号 / 反引号 / 控制字符，首尾无空白） */
export function isValidIisSiteName(name: string): boolean {
  return isValidIisPoolName(name)
}

/**
 * Windows 物理路径合法性：必须是盘符绝对路径（X:\...）或 UNC 路径（\\server\share\...），
 * 禁引号 / 反引号 / 控制字符（路径会拼进 PowerShell 单引号字符串）。
 */
export function isValidWindowsPath(path: string): boolean {
  if (typeof path !== 'string') return false
  if (path.length === 0 || path.length > IIS_PATH_MAX) return false
  const isDrive = /^[A-Za-z]:[\\/]/.test(path)
  const isUnc = /^\\\\[^\\/]+[\\/][^\\/]+/.test(path)
  if (!isDrive && !isUnc) return false
  if (path !== path.trimEnd()) return false
  for (const ch of path) {
    const code = ch.charCodeAt(0)
    if (code < 32) return false
    if (ch === "'" || ch === '"' || ch === '`') return false
  }
  return true
}

/** 端口合法性：1-65535 整数 */
export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

/** 主机名合法性：留空合法（绑定全部主机）；非空只允许字母数字点横线下划线 */
export function isValidIisHost(host: string): boolean {
  if (typeof host !== 'string') return false
  const h = host.trim()
  if (h.length === 0) return true
  if (h.length > 255) return false
  return /^[A-Za-z0-9._-]+$/.test(h)
}

/** 部署站点时可一并设置的应用池简化配置 */
export interface IisPoolQuickPatch {
  runtimeVersion?: IisRuntimeVersion
  pipelineMode?: IisPipelineMode
  enable32Bit?: boolean
}

export interface IisSiteDeployOptions {
  siteName: string
  physicalPath: string
  port: number
  /** 主机名（可选；留空绑定全部主机） */
  host?: string
  appPoolName: string
  /** true = 不存在时新建应用池；false = appPoolName 必须已存在 */
  createPool: boolean
  /** createPool 时可附带的应用池基础设置 */
  poolPatch?: IisPoolQuickPatch
}

function validateQuickPatch(patch: IisPoolQuickPatch | undefined): string | null {
  if (!patch) return null
  if (patch.runtimeVersion !== undefined && !isRuntimeVersion(patch.runtimeVersion)) {
    return 'CLR 版本不合法'
  }
  if (patch.pipelineMode !== undefined && !isPipelineMode(patch.pipelineMode)) {
    return '管道模式不合法'
  }
  return null
}

/** 校验站点部署参数，返回错误信息；null 表示合法 */
export function validateSiteDeployOptions(opts: IisSiteDeployOptions): string | null {
  if (!isValidIisSiteName(opts.siteName)) return '站点名称不合法（不能含引号 / 换行，不超过 64 字符）'
  if (!isValidWindowsPath(opts.physicalPath)) return '物理路径必须是绝对路径（如 D:\\site）'
  if (!isValidPort(opts.port)) return '端口必须是 1-65535 的整数'
  if (!isValidIisHost(opts.host ?? '')) return '主机名只允许字母、数字、点、横线、下划线'
  if (!isValidIisPoolName(opts.appPoolName)) return '应用池名称不合法'
  const patchError = validateQuickPatch(opts.poolPatch)
  if (patchError) return patchError
  return null
}

function quickPatchSetters(patch: IisPoolQuickPatch | undefined, indent: string): string[] {
  if (!patch) return []
  // POOL_PATH 由调用方（buildIisSiteDeployScript）替换为实际应用池路径
  const lines: string[] = []
  const emit = (pathExpr: string, propName: string, valueExpr: string, tag: string): void => {
    lines.push(
      `${indent}try { Set-ItemProperty -Path ${pathExpr} -Name ${propName} -Value ${valueExpr} -ErrorAction Stop; $data.applied += '${tag}' } catch { $data.errors += [string]$_.Exception.Message }`
    )
  }
  if (patch.runtimeVersion !== undefined) {
    emit('POOL_PATH', 'managedRuntimeVersion', `'${patch.runtimeVersion}'`, 'runtimeVersion')
  }
  if (patch.pipelineMode !== undefined) {
    emit('POOL_PATH', 'managedPipelineMode', `'${patch.pipelineMode}'`, 'pipelineMode')
  }
  if (patch.enable32Bit !== undefined) {
    emit('POOL_PATH', 'enable32BitAppOnWin64', `$${patch.enable32Bit ? 'true' : 'false'}`, 'enable32Bit')
  }
  return lines
}

/**
 * 部署网站项目（需要管理员）：
 * - 站点已存在 → 更新物理路径与应用池（不动绑定），尝试重启站点；
 * - 站点不存在 → 按需新建应用池（可附带基础设置），再 New-Website 绑定端口 / 主机名，最后启动站点。
 */
export function buildIisSiteDeployScript(opts: IisSiteDeployOptions): string {
  const err = validateSiteDeployOptions(opts)
  if (err) throw new Error(err)
  const site = opts.siteName
  const pool = opts.appPoolName
  const sitePath = `'IIS:\\Sites\\${site}'`
  const poolPath = `'IIS:\\AppPools\\${pool}'`
  const statements: string[] = []
  statements.push('try {')
  statements.push('  Import-Module WebAdministration -ErrorAction Stop')
  statements.push('  $data.applied = @()')
  statements.push('  $data.errors = @()')
  statements.push('  $data.created = $false')
  statements.push('  $data.updated = $false')
  statements.push('  $data.poolCreated = $false')
  statements.push('  $abort = $false')
  // 站点已存在 → 更新
  statements.push(`  if (Test-Path ${sitePath}) {`)
  statements.push('    $data.updated = $true')
  statements.push(
    `    try { Set-ItemProperty -Path ${sitePath} -Name physicalPath -Value '${opts.physicalPath}' -ErrorAction Stop } catch { $ok = $false; $err = [string]$_.Exception.Message }`
  )
  statements.push(
    `    try { Set-ItemProperty -Path ${sitePath} -Name applicationPool -Value '${pool}' -ErrorAction Stop } catch { $ok = $false; $err = [string]$_.Exception.Message }`
  )
  statements.push('  } else {')
  // 应用池准备
  if (opts.createPool) {
    statements.push(`    if (Test-Path ${poolPath}) { $data.poolExisted = $true }`)
    statements.push('    else {')
    statements.push(
      `      try { New-WebAppPool -Name '${pool}' -ErrorAction Stop | Out-Null; $data.poolCreated = $true } catch { $ok = $false; $err = [string]$_.Exception.Message; $abort = $true }`
    )
    for (const s of quickPatchSetters(opts.poolPatch, '      ')) {
      statements.push(s.replace(/POOL_PATH/g, poolPath))
    }
    statements.push('    }')
  } else {
    statements.push(`    if (-not (Test-Path ${poolPath})) { $ok = $false; $err = '应用池 ${pool} 不存在，请先创建或选择「新建应用池」'; $abort = $true }`)
  }
  // 新建站点
  const hostArg = opts.host && opts.host.trim() ? ` -HostHeader '${opts.host.trim()}'` : ''
  statements.push('    if (-not $abort) {')
  statements.push(
    `      try { New-Website -Name '${site}' -PhysicalPath '${opts.physicalPath}' -Port ${opts.port}${hostArg} -ApplicationPool '${pool}' -ErrorAction Stop | Out-Null; $data.created = $true } catch { $ok = $false; $err = [string]$_.Exception.Message }`
  )
  statements.push('    }')
  statements.push('  }')
  // 启动站点（幂等：更新场景也可能处于停止状态）
  statements.push(`  try { Start-WebSite -Name '${site}' -ErrorAction SilentlyContinue } catch {}`)
  statements.push('} catch { $ok = $false; $err = [string]$_.Exception.Message }')
  return wrapScript(statements, '@{ created = $false; updated = $false }')
}

export type IisSiteAction = 'start' | 'stop'

const SITE_ACTION_CMDS: Record<IisSiteAction, string> = {
  start: 'Start-WebSite',
  stop: 'Stop-WebSite'
}

/** 站点启动 / 停止（需要管理员） */
export function buildIisSiteActionScript(name: string, action: IisSiteAction): string {
  if (!isValidIisSiteName(name)) {
    throw new Error(`站点名称不合法：${name}`)
  }
  const cmd = SITE_ACTION_CMDS[action]
  if (!cmd) {
    throw new Error(`未知站点操作：${action}`)
  }
  return wrapScript(
    [`try { ${cmd} -Name '${name}' -ErrorAction Stop } catch { $ok = $false; $err = [string]$_.Exception.Message }`],
    `@{ action = '${action}'; name = '${name}' }`
  )
}

export interface IisSiteRemoveOptions {
  siteName: string
  /** 是否顺带删除站点使用的应用池 */
  removePool: boolean
  /** removePool 时生效 */
  poolName?: string
}

/** 卸载网站项目（需要管理员）：先停站点再移除；可选顺带删除应用池 */
export function buildIisSiteRemoveScript(opts: IisSiteRemoveOptions): string {
  if (!isValidIisSiteName(opts.siteName)) {
    throw new Error(`站点名称不合法：${opts.siteName}`)
  }
  if (opts.removePool) {
    const pool = opts.poolName ?? ''
    if (!isValidIisPoolName(pool)) {
      throw new Error(`应用池名称不合法：${pool}`)
    }
  }
  const statements: string[] = []
  statements.push('try {')
  statements.push('  Import-Module WebAdministration -ErrorAction Stop')
  statements.push(`  try { Stop-WebSite -Name '${opts.siteName}' -ErrorAction SilentlyContinue } catch {}`)
  statements.push(
    `  try { Remove-Website -Name '${opts.siteName}' -ErrorAction Stop } catch { $ok = $false; $err = [string]$_.Exception.Message }`
  )
  if (opts.removePool) {
    const pool = opts.poolName ?? ''
    // 只删「没有其他站点在用」的应用池，避免误删共用池
    statements.push(`  $inUse = $false`)
    statements.push(`  try { $inUse = @(Get-Website | Where-Object { $_.applicationPool -eq '${pool}' }).Count -gt 0 } catch {}`)
    statements.push('  if (-not $inUse) {')
    statements.push(
      `    try { Remove-WebAppPool -Name '${pool}' -ErrorAction Stop } catch { $data.poolError = [string]$_.Exception.Message }`
    )
    statements.push('  } else { $data.poolKept = $true }')
  }
  statements.push('} catch { $ok = $false; $err = [string]$_.Exception.Message }')
  return wrapScript(statements, '@{ poolError = \'\'; poolKept = $false }')
}

/** 从绑定列表推导可访问的 http URL（如 http://localhost:8080）；推不出来返回空串 */
export function siteUrlFromBindings(bindings: readonly string[]): string {
  for (const raw of bindings) {
    const b = String(raw ?? '')
    const m = /^([^:]*):(\d+):/.exec(b)
    if (!m) continue
    const host = m[1] === '*' || m[1] === '' ? 'localhost' : m[1]
    const port = m[2]
    const portPart = port === '80' ? '' : `:${port}`
    return `http://${host}${portPart}`
  }
  return ''
}

/* ----------------------------- 输出解析 ----------------------------- */

/** 解析脚本输出的 JSON 信封；解析失败时返回 ok=false 的兜底信封 */
export function parseIisEnvelope<T = unknown>(stdout: string): IisEnvelope<T> {
  const text = String(stdout ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
  const start = text.indexOf('{')
  if (start < 0) {
    return { ok: false, error: 'IIS 脚本没有返回有效输出', data: null as T }
  }
  try {
    const parsed = JSON.parse(text.slice(start)) as IisEnvelope<T>
    if (typeof parsed?.ok !== 'boolean') {
      return { ok: false, error: 'IIS 脚本返回格式异常', data: null as T }
    }
    return { ok: parsed.ok, error: String(parsed.error ?? ''), data: parsed.data ?? (null as T) }
  } catch (err) {
    return {
      ok: false,
      error: `IIS 脚本输出解析失败：${err instanceof Error ? err.message : '未知错误'}`,
      data: null as T
    }
  }
}

/** PS 5.1 的 ConvertTo-Json 单元素会退化为对象，这里统一回数组 */
export function toArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value === null || value === undefined) return []
  return [value as T]
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value)
}

function bool(value: unknown): boolean {
  return value === true
}

function normalizePool(raw: unknown): IisAppPool {
  const r = (raw ?? {}) as Record<string, unknown>
  return {
    name: str(r.name),
    state: str(r.state) || 'Unknown',
    runtimeVersion: str(r.runtimeVersion),
    pipelineMode: str(r.pipelineMode),
    identityType: str(r.identityType),
    userName: str(r.userName),
    enable32Bit: bool(r.enable32Bit),
    autoStart: bool(r.autoStart)
  }
}

function normalizeModule(raw: unknown): IisGlobalModule {
  const r = (raw ?? {}) as Record<string, unknown>
  return { name: str(r.name), image: str(r.image), preCondition: str(r.preCondition) }
}

function normalizeFeature(raw: unknown): IisFeatureState {
  const r = (raw ?? {}) as Record<string, unknown>
  return { id: str(r.id), state: str(r.state) || 'Unknown' }
}

function normalizeSite(raw: unknown): IisSite {
  const r = (raw ?? {}) as Record<string, unknown>
  return {
    name: str(r.name),
    state: str(r.state) || 'Unknown',
    physicalPath: str(r.physicalPath),
    appPool: str(r.appPool),
    bindings: toArray<string>(r.bindings).map((b) => str(b)).filter((b) => b.length > 0)
  }
}

/** 从信封里取出规范化的综合查询数据 */
export function extractQueryData(env: IisEnvelope<unknown>): IisQueryData {
  const data = (env.data ?? {}) as Record<string, unknown>
  return {
    sites: toArray<unknown>(data.sites).map(normalizeSite),
    pools: toArray<unknown>(data.pools).map(normalizePool),
    modules: toArray<unknown>(data.modules).map(normalizeModule),
    features: toArray<unknown>(data.features).map(normalizeFeature)
  }
}

/* ----------------------------- 展示辅助 ----------------------------- */

const POOL_STATE_LABELS: Record<string, string> = {
  Started: '运行中',
  Stopped: '已停止',
  Starting: '启动中',
  Stopping: '停止中',
  Unknown: '未知'
}

export function poolStateLabel(state: string): string {
  return POOL_STATE_LABELS[state] ?? state
}

/** 站点状态与应用池状态共用同一组标签 */
export const siteStateLabel = poolStateLabel

const FEATURE_STATE_LABELS: Record<string, string> = {
  Enabled: '已启用',
  Disabled: '未启用',
  DisabledWithPayloadRemoved: '已移除'
}

export function featureStateLabel(state: string): string {
  return FEATURE_STATE_LABELS[state] ?? state
}

/** W3SVC / WAS 服务状态标签 */
export function serviceStateLabel(state: string): string {
  if (state === 'Running') return '运行中'
  if (state === 'Stopped') return '已停止'
  if (state === 'NotInstalled') return '未安装'
  if (state === 'StartPending') return '启动中'
  if (state === 'StopPending') return '停止中'
  return state
}
