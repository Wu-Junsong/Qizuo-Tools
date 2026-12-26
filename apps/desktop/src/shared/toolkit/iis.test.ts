import { describe, expect, it } from 'vitest'
import {
  buildIisDeployScript,
  buildIisPoolActionScript,
  buildIisPoolCreateScript,
  buildIisPoolEditScript,
  buildIisQueryScript,
  buildIisSiteActionScript,
  buildIisSiteDeployScript,
  buildIisSiteRemoveScript,
  buildIisStatusScript,
  buildIisUninstallScript,
  extractQueryData,
  featureStateLabel,
  IIS_PRESETS,
  isIdentityType,
  isKnownFeatureId,
  isPipelineMode,
  isRuntimeVersion,
  isValidIisHost,
  isValidIisPoolName,
  isValidPort,
  isValidWindowsPath,
  parseIisEnvelope,
  poolStateLabel,
  serviceStateLabel,
  siteStateLabel,
  siteUrlFromBindings,
  toArray,
  validatePoolPatch,
  validateSiteDeployOptions
} from './iis'

describe('isKnownFeatureId', () => {
  it('白名单内的功能 ID 通过', () => {
    for (const f of IIS_PRESETS.aspnet.features) {
      expect(isKnownFeatureId(f)).toBe(true)
    }
  })

  it('白名单外的功能 ID 拒绝（防注入入口之一）', () => {
    expect(isKnownFeatureId('IIS-NotAFeature')).toBe(false)
    expect(isKnownFeatureId('Some-evil;Start-Process')).toBe(false)
    expect(isKnownFeatureId('')).toBe(false)
  })

  it('预设包含的功能全部在清单内', () => {
    for (const preset of [IIS_PRESETS.core, IIS_PRESETS.aspnet]) {
      for (const id of preset.features) {
        expect(isKnownFeatureId(id)).toBe(true)
      }
    }
  })
})

describe('isValidIisPoolName', () => {
  it('常规名称通过', () => {
    expect(isValidIisPoolName('DefaultAppPool')).toBe(true)
    expect(isValidIisPoolName('工地账本池')).toBe(true)
    expect(isValidIisPoolName('pool-01')).toBe(true)
  })

  it('引号 / 反引号 / 控制字符 / 换行拒绝', () => {
    expect(isValidIisPoolName("pool'x")).toBe(false)
    expect(isValidIisPoolName('pool"x')).toBe(false)
    expect(isValidIisPoolName('pool`x')).toBe(false)
    expect(isValidIisPoolName('pool\nx')).toBe(false)
    expect(isValidIisPoolName('pool\tx')).toBe(false)
  })

  it('空名 / 超长 / 首尾空白拒绝', () => {
    expect(isValidIisPoolName('')).toBe(false)
    expect(isValidIisPoolName(' pool ')).toBe(false)
    expect(isValidIisPoolName('a'.repeat(65))).toBe(false)
    expect(isValidIisPoolName('a'.repeat(64))).toBe(true)
  })
})

describe('枚举与补丁校验', () => {
  it('枚举判断', () => {
    expect(isRuntimeVersion('v4.0')).toBe(true)
    expect(isRuntimeVersion('')).toBe(true)
    expect(isRuntimeVersion('v9.9')).toBe(false)
    expect(isPipelineMode('Integrated')).toBe(true)
    expect(isPipelineMode('Bogus')).toBe(false)
    expect(isIdentityType('ApplicationPoolIdentity')).toBe(true)
    expect(isIdentityType('Root')).toBe(false)
  })

  it('SpecificUser 必须给 DOMAIN\\user 形式的用户名', () => {
    expect(validatePoolPatch({ identityType: 'SpecificUser' })).toContain('用户名')
    expect(validatePoolPatch({ identityType: 'SpecificUser', userName: 'NoSlash' })).toContain('用户名')
    expect(validatePoolPatch({ identityType: 'SpecificUser', userName: 'WORKGROUP\\web' })).toBeNull()
    expect(validatePoolPatch({ identityType: 'NetworkService' })).toBeNull()
  })

  it('非法枚举值报错', () => {
    // 类型上不允许，这里强制模拟外部输入
    const bad = { pipelineMode: 'X' } as unknown as Parameters<typeof validatePoolPatch>[0]
    expect(validatePoolPatch(bad)).toContain('管道模式')
  })

  it('密码含引号拒绝', () => {
    const bad = { identityType: 'SpecificUser', userName: 'a\\b', password: "x'y" } as unknown as Parameters<
      typeof validatePoolPatch
    >[0]
    expect(validatePoolPatch(bad)).toContain('密码')
  })
})

describe('脚本构建', () => {
  it('状态脚本包含注册表路径与服务探测', () => {
    const s = buildIisStatusScript()
    expect(s).toContain('HKLM:\\SOFTWARE\\Microsoft\\InetStp')
    expect(s).toContain('W3SVC')
    expect(s).toContain('ConvertTo-Json')
    expect(s).toContain('[Console]::OutputEncoding')
  })

  it('综合查询脚本包含三块数据源', () => {
    const s = buildIisQueryScript()
    expect(s).toContain('WebAdministration')
    expect(s).toContain('IIS:\\AppPools')
    expect(s).toContain('Get-WebGlobalModule')
    expect(s).toContain('Get-WindowsOptionalFeature')
  })

  it('部署脚本逐个启用白名单功能', () => {
    const s = buildIisDeployScript(['IIS-StaticContent', 'IIS-ASPNET45'])
    expect(s).toContain("Enable-WindowsOptionalFeature -Online -FeatureName $f -All -NoRestart")
    expect(s).toContain("'IIS-StaticContent'")
    expect(s).toContain("'IIS-ASPNET45'")
  })

  it('卸载脚本针对 WebServerRole', () => {
    const s = buildIisUninstallScript()
    expect(s).toContain("Disable-WindowsOptionalFeature -Online -FeatureName 'IIS-WebServerRole'")
  })

  it('编辑脚本只包含指定字段', () => {
    const s = buildIisPoolEditScript('MyPool', { pipelineMode: 'Classic', enable32Bit: true })
    expect(s).toContain("'IIS:\\AppPools\\MyPool'")
    expect(s).toContain("managedPipelineMode -Value 'Classic'")
    expect(s).toContain('enable32BitAppOnWin64 -Value $true')
    expect(s).not.toContain('managedRuntimeVersion')
    expect(s).not.toContain('identityType')
  })

  it('新建脚本先建池再套设置，失败时跳过设置', () => {
    const s = buildIisPoolCreateScript('NewPool', { autoStart: false })
    expect(s).toContain("New-WebAppPool -Name 'NewPool'")
    expect(s).toContain('$created = $true')
    expect(s).toContain('if ($created) {')
    expect(s).toContain('autoStart -Value $false')
  })

  it('SpecificUser 编辑带用户名与密码', () => {
    const s = buildIisPoolEditScript('P', {
      identityType: 'SpecificUser',
      userName: 'DOM\\svc',
      password: 's3cret'
    })
    expect(s).toContain("-Name userName -Value 'DOM\\svc'")
    expect(s).toContain("-Name password -Value 's3cret'")
    expect(s).toContain('\\processModel')
  })

  it('名称不合法时抛错而不是生成脚本', () => {
    expect(() => buildIisPoolActionScript("x'y", 'start')).toThrow()
    expect(() => buildIisPoolEditScript('x', { runtimeVersion: 'v9' as never })).toThrow()
  })

  it('操作脚本使用对应命令', () => {
    expect(buildIisPoolActionScript('A', 'start')).toContain('Start-WebAppPool')
    expect(buildIisPoolActionScript('A', 'stop')).toContain('Stop-WebAppPool')
    expect(buildIisPoolActionScript('A', 'recycle')).toContain('Restart-WebAppPool')
    expect(buildIisPoolActionScript('A', 'delete')).toContain('Remove-WebAppPool')
  })
})

describe('parseIisEnvelope', () => {
  it('正常信封解析', () => {
    const env = parseIisEnvelope('{"ok":true,"error":"","data":{"a":1}}')
    expect(env.ok).toBe(true)
    expect(env.data).toEqual({ a: 1 })
  })

  it('BOM 与前置噪声容忍', () => {
    const env = parseIisEnvelope('\uFEFF  noise {"ok":false,"error":"boom"}')
    expect(env.ok).toBe(false)
    expect(env.error).toBe('boom')
  })

  it('空 / 垃圾输出兜底', () => {
    expect(parseIisEnvelope('').ok).toBe(false)
    expect(parseIisEnvelope('not json at all').ok).toBe(false)
    expect(parseIisEnvelope('{"weird":1}').ok).toBe(false)
  })
})

describe('toArray 与规范化提取', () => {
  it('单元素对象包装为数组（PS 5.1 ConvertTo-Json 退化）', () => {
    expect(toArray({ a: 1 })).toEqual([{ a: 1 }])
    expect(toArray([1, 2])).toEqual([1, 2])
    expect(toArray(null)).toEqual([])
  })

  it('extractQueryData 规范化字段类型', () => {
    const env = parseIisEnvelope<unknown>(
      JSON.stringify({
        ok: true,
        error: '',
        data: {
          pools: {
            name: 'P1',
            state: 'Started',
            enable32Bit: true,
            autoStart: false,
            runtimeVersion: 'v4.0'
          },
          modules: [{ name: 'HttpModule', image: 'x.dll' }],
          features: null
        }
      })
    )
    const data = extractQueryData(env)
    expect(data.pools).toHaveLength(1)
    expect(data.pools[0]?.enable32Bit).toBe(true)
    expect(data.pools[0]?.pipelineMode).toBe('')
    expect(data.modules[0]?.preCondition).toBe('')
    expect(data.features).toEqual([])
  })
})

describe('展示辅助', () => {
  it('状态标签', () => {
    expect(poolStateLabel('Started')).toBe('运行中')
    expect(poolStateLabel('Stopped')).toBe('已停止')
    expect(poolStateLabel('Whatever')).toBe('Whatever')
    expect(featureStateLabel('Enabled')).toBe('已启用')
    expect(featureStateLabel('DisabledWithPayloadRemoved')).toBe('已移除')
    expect(serviceStateLabel('Running')).toBe('运行中')
    expect(serviceStateLabel('NotInstalled')).toBe('未安装')
    expect(siteStateLabel('Started')).toBe('运行中')
  })
})

describe('isValidWindowsPath', () => {
  it('盘符绝对路径通过', () => {
    expect(isValidWindowsPath('C:\\inetpub\\wwwroot')).toBe(true)
    expect(isValidWindowsPath('D:\\site')).toBe(true)
    expect(isValidWindowsPath('e:/www/app')).toBe(true)
    expect(isValidWindowsPath('D:\\带 中文 的目录')).toBe(true)
  })

  it('UNC 路径通过', () => {
    expect(isValidWindowsPath('\\\\server\\share\\app')).toBe(true)
  })

  it('相对路径 / 空串拒绝', () => {
    expect(isValidWindowsPath('site')).toBe(false)
    expect(isValidWindowsPath('.\\site')).toBe(false)
    expect(isValidWindowsPath('')).toBe(false)
  })

  it('引号 / 反引号 / 控制字符拒绝（防注入入口）', () => {
    expect(isValidWindowsPath("C:\\a'b")).toBe(false)
    expect(isValidWindowsPath('C:\\a"b')).toBe(false)
    expect(isValidWindowsPath('C:\\a`b')).toBe(false)
    expect(isValidWindowsPath('C:\\a\nb')).toBe(false)
  })

  it('超长路径拒绝', () => {
    expect(isValidWindowsPath(`C:\\${'a'.repeat(300)}`)).toBe(false)
  })
})

describe('isValidPort / isValidIisHost', () => {
  it('端口 1-65535', () => {
    expect(isValidPort(1)).toBe(true)
    expect(isValidPort(65535)).toBe(true)
    expect(isValidPort(0)).toBe(false)
    expect(isValidPort(65536)).toBe(false)
    expect(isValidPort(80.5)).toBe(false)
    expect(isValidPort(Number.NaN)).toBe(false)
  })

  it('主机名留空合法，非空只允许安全字符', () => {
    expect(isValidIisHost('')).toBe(true)
    expect(isValidIisHost('  ')).toBe(true)
    expect(isValidIisHost('localhost')).toBe(true)
    expect(isValidIisHost('api.example.com')).toBe(true)
    expect(isValidIisHost("evil'Invoke")).toBe(false)
    expect(isValidIisHost('a b')).toBe(false)
    expect(isValidIisHost('*')).toBe(false)
  })
})

describe('validateSiteDeployOptions', () => {
  const base = {
    siteName: 'MySite',
    physicalPath: 'D:\\www\\mysite',
    port: 8080,
    host: '',
    appPoolName: 'MySite.Pool',
    createPool: true,
    poolPatch: { runtimeVersion: 'v4.0', pipelineMode: 'Integrated' } as const
  }

  it('合法参数通过', () => {
    expect(validateSiteDeployOptions(base)).toBeNull()
  })

  it('各项非法参数给出中文错误', () => {
    expect(validateSiteDeployOptions({ ...base, siteName: 'bad"name' })).toContain('站点名称')
    expect(validateSiteDeployOptions({ ...base, physicalPath: 'relative' })).toContain('物理路径')
    expect(validateSiteDeployOptions({ ...base, port: 0 })).toContain('端口')
    expect(validateSiteDeployOptions({ ...base, host: "a'b" })).toContain('主机名')
    expect(validateSiteDeployOptions({ ...base, appPoolName: '' })).toContain('应用池')
    expect(
      validateSiteDeployOptions({
        ...base,
        poolPatch: { runtimeVersion: 'v9.9', pipelineMode: 'Bogus' } as unknown as { runtimeVersion: 'v4.0'; pipelineMode: 'Integrated' }
      })
    ).toContain('CLR')
  })
})

describe('buildIisSiteDeployScript', () => {
  it('新建分支：包含应用池创建与 New-Website 绑定', () => {
    const s = buildIisSiteDeployScript({
      siteName: 'MySite',
      physicalPath: 'D:\\www\\mysite',
      port: 8080,
      host: 'api.example.com',
      appPoolName: 'MySite.Pool',
      createPool: true,
      poolPatch: { runtimeVersion: 'v4.0', pipelineMode: 'Integrated', enable32Bit: true }
    })
    expect(s).toContain("Import-Module WebAdministration")
    expect(s).toContain("New-WebAppPool -Name 'MySite.Pool'")
    expect(s).toContain("-Name managedRuntimeVersion -Value 'v4.0'")
    expect(s).toContain("-Name managedPipelineMode -Value 'Integrated'")
    expect(s).toContain('-Name enable32BitAppOnWin64 -Value $true')
    expect(s).toContain("New-Website -Name 'MySite' -PhysicalPath 'D:\\www\\mysite' -Port 8080 -HostHeader 'api.example.com' -ApplicationPool 'MySite.Pool'")
    expect(s).toContain("Start-WebSite -Name 'MySite'")
  })

  it('省略主机名时不带 HostHeader', () => {
    const s = buildIisSiteDeployScript({
      siteName: 'S',
      physicalPath: 'D:\\s',
      port: 80,
      appPoolName: 'P',
      createPool: false
    })
    expect(s).not.toContain('HostHeader')
    expect(s).toContain('-Port 80')
    expect(s).toContain("应用池 P 不存在")
  })

  it('非法参数直接抛错（不生成脚本）', () => {
    expect(() =>
      buildIisSiteDeployScript({
        siteName: "bad'site",
        physicalPath: 'D:\\x',
        port: 80,
        appPoolName: 'P',
        createPool: true
      })
    ).toThrow()
    expect(() =>
      buildIisSiteDeployScript({
        siteName: 'S',
        physicalPath: "D:\\x';rm",
        port: 80,
        appPoolName: 'P',
        createPool: true
      })
    ).toThrow()
  })
})

describe('buildIisSiteActionScript / buildIisSiteRemoveScript', () => {
  it('启动 / 停止', () => {
    expect(buildIisSiteActionScript('S1', 'start')).toContain('Start-WebSite')
    expect(buildIisSiteActionScript('S1', 'stop')).toContain('Stop-WebSite')
    expect(() => buildIisSiteActionScript('bad"name', 'start')).toThrow()
  })

  it('仅卸载站点：不触碰应用池', () => {
    const s = buildIisSiteRemoveScript({ siteName: 'S1', removePool: false })
    expect(s).toContain("Remove-Website -Name 'S1'")
    expect(s).not.toContain('Remove-WebAppPool')
  })

  it('顺带删池时带「无其他站点使用」守卫', () => {
    const s = buildIisSiteRemoveScript({ siteName: 'S1', removePool: true, poolName: 'P1' })
    expect(s).toContain("Remove-Website -Name 'S1'")
    expect(s).toContain("$inUse = $false")
    expect(s).toContain("Remove-WebAppPool -Name 'P1'")
    expect(s).toContain("poolKept = $true")
  })

  it('removePool 但池名非法时抛错', () => {
    expect(() => buildIisSiteRemoveScript({ siteName: 'S1', removePool: true, poolName: 'bad"pool' })).toThrow()
    expect(() => buildIisSiteRemoveScript({ siteName: 'S1', removePool: true })).toThrow()
  })
})

describe('siteUrlFromBindings', () => {
  it('通配绑定回退 localhost', () => {
    expect(siteUrlFromBindings(['*:8080:', 'localhost:80:/'])).toBe('http://localhost:8080')
  })

  it('主机名绑定与 80 端口省略端口', () => {
    expect(siteUrlFromBindings(['api.example.com:80:/'])).toBe('http://api.example.com')
    expect(siteUrlFromBindings(['localhost:8000:'])).toBe('http://localhost:8000')
  })

  it('无法解析时返回空串', () => {
    expect(siteUrlFromBindings([])).toBe('')
    expect(siteUrlFromBindings(['garbage'])).toBe('')
  })
})

describe('综合查询包含 sites', () => {
  it('单元素 sites 退化为对象时归一化回数组', () => {
    const env = parseIisEnvelope<unknown>(
      JSON.stringify({
        ok: true,
        error: '',
        data: {
          sites: {
            name: 'S1',
            state: 'Started',
            physicalPath: 'D:\\s',
            appPool: 'P1',
            bindings: '*:80:'
          },
          pools: [],
          modules: [],
          features: []
        }
      })
    )
    const data = extractQueryData(env)
    expect(data.sites).toHaveLength(1)
    expect(data.sites[0]?.name).toBe('S1')
    expect(data.sites[0]?.bindings).toEqual(['*:80:'])
  })

  it('查询脚本同时查询站点与应用池', () => {
    const s = buildIisQueryScript()
    expect(s).toContain('Get-Website')
    expect(s).toContain('Get-ChildItem \'IIS:\\AppPools\'')
    expect(s).toContain('bindingInformation')
  })
})
