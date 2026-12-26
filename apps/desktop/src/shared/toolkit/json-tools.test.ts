import { describe, expect, it } from 'vitest'
import {
  detectDuplicateKeys,
  formatJson,
  jsonPathOfIndex,
  jsonPathOfKey,
  locateJsonError,
  protectBigInts,
  repairJson,
  restoreBigInts,
  sortKeysDeep,
  unescapeText
} from './json-tools'

describe('unescapeText', () => {
  it('还原日志里被转义过的 JSON', () => {
    expect(unescapeText('{\\"a\\":1}\\n')).toBe('{"a":1}\n')
  })

  it('支持 \\uXXXX 与 \\t', () => {
    expect(unescapeText('\\u4e2d\\t')).toBe('中\t')
  })

  it('双反斜杠只还原一层，不误伤后续字符', () => {
    expect(unescapeText('a\\\\nb')).toBe('a\\nb')
  })

  it('无法识别的转义原样保留', () => {
    expect(unescapeText('a\\qb')).toBe('a\\qb')
  })
})

describe('repairJson', () => {
  it('修复注释 / 单引号 / 尾随逗号 / 裸键名', () => {
    const raw = `{
      // 用户信息
      name: 'Qizuo',
      /* 工具列表 */
      tools: ['json', 'zip',],
    }`
    const result = repairJson(raw)
    expect(result.count).toBeGreaterThan(0)
    expect(result.fixes.length).toBeGreaterThan(0)
    expect(JSON.parse(result.text)).toEqual({ name: 'Qizuo', tools: ['json', 'zip'] })
  })

  it('字符串里的注释符号与逗号不受影响', () => {
    const raw = '{"url":"a//b","text":"x,}","plan":"1,2"}'
    const result = repairJson(raw)
    expect(result.count).toBe(0)
    expect(result.text).toBe(raw)
  })

  it('标准 JSON 不做任何改动', () => {
    const raw = '{"a":1,"b":[1,2]}'
    expect(repairJson(raw)).toEqual({ text: raw, fixes: [], count: 0 })
  })

  it('修复项按类别聚合，便于界面提示', () => {
    const result = repairJson("{a:'1',b:'2'}")
    expect(result.fixes).toEqual(['单引号改双引号 2 处', '补全键名引号 2 处'])
    expect(JSON.parse(result.text)).toEqual({ a: '1', b: '2' })
  })
})

describe('detectDuplicateKeys', () => {
  it('检测同级重复键并给出 JSONPath', () => {
    const issues = detectDuplicateKeys('{"data":{"list":[{"name":"a","name":"b"}]},"ok":1}')
    expect(issues).toEqual([{ key: 'name', path: '$.data.list[0].name', count: 2 }])
  })

  it('三次以上重复记录出现次数', () => {
    const issues = detectDuplicateKeys('{"a":1,"a":2,"a":3}')
    expect(issues[0]?.count).toBe(3)
  })

  it('不同层级同名键不算重复', () => {
    expect(detectDuplicateKeys('{"a":{"a":1},"b":{"a":2}}')).toEqual([])
  })

  it('数组元素之间互不影响', () => {
    expect(detectDuplicateKeys('[{"a":1},{"a":2}]')).toEqual([])
  })

  it('容错扫描：带注释与裸键名也能检出', () => {
    const issues = detectDuplicateKeys(`{
      // 配置
      a: 1,
      a: 2
    }`)
    expect(issues[0]?.key).toBe('a')
  })
})

describe('JSONPath 拼接', () => {
  it('合法标识符用点号，其余用下标写法', () => {
    expect(jsonPathOfKey('$', 'name')).toBe('$.name')
    expect(jsonPathOfKey('$.list', 'a-b')).toBe('$.list["a-b"]')
    expect(jsonPathOfIndex('$.list', 2)).toBe('$.list[2]')
  })
})

describe('locateJsonError', () => {
  const text = '{\n  "a": 1,\n  "b": }\n'

  it('从 position 换算出行列号', () => {
    const location = locateJsonError('Unexpected token } in JSON at position 19', text)
    expect(location).toEqual({ line: 3, column: 8, position: 19 })
  })

  it('从 (line X column Y) 换算回字符偏移', () => {
    const location = locateJsonError('"{\\"a\\":}" is not valid JSON (line 3 column 8)', text)
    expect(location?.line).toBe(3)
    expect(location?.column).toBe(8)
    expect(text.slice(location?.position ?? 0, (location?.position ?? 0) + 1)).toBe('}')
  })

  it('消息里没有位置信息时返回 null', () => {
    expect(locateJsonError('Unexpected end of JSON input', text)).toBeNull()
  })
})

describe('protectBigInts / restoreBigInts', () => {
  it('长整数换成占位字符串，还原后精度不丢', () => {
    const raw = '{"id":9007199254740993,"small":42}'
    const guard = protectBigInts(raw)
    expect(guard.literals).toEqual(['9007199254740993'])
    expect(guard.text).toBe('{"id":"__QZ_BIGINT_0__","small":42}')
    expect(restoreBigInts(JSON.stringify(JSON.parse(guard.text)), guard.literals)).toBe(raw)
  })

  it('字符串里的长数字不动', () => {
    expect(protectBigInts('{"code":"1234567890123456789"}').literals).toHaveLength(0)
  })

  it('负数同样保护，小数不误伤', () => {
    expect(protectBigInts('{"a":-12345678901234567}').literals).toEqual(['-12345678901234567'])
    expect(protectBigInts('{"a":1.234567890123456789}').literals).toHaveLength(0)
  })

  it('多个大整数按顺序编号', () => {
    const guard = protectBigInts('[111111111111111111,222222222222222222]')
    expect(guard.literals).toHaveLength(2)
    expect(guard.text).toBe('["__QZ_BIGINT_0__","__QZ_BIGINT_1__"]')
    expect(restoreBigInts(guard.text, guard.literals)).toBe('[111111111111111111,222222222222222222]')
  })
})

describe('sortKeysDeep', () => {
  it('递归按键名排序，数组顺序不变', () => {
    const sorted = sortKeysDeep({ b: 1, a: { d: 4, c: [{ f: 6, e: 5 }] } })
    expect(Object.keys(sorted as Record<string, unknown>)).toEqual(['a', 'b'])
    const nested = (sorted as Record<string, unknown>).a as Record<string, unknown>
    expect(Object.keys(nested)).toEqual(['c', 'd'])
    const list = nested.c as Array<Record<string, unknown>>
    expect(Object.keys(list[0] as Record<string, unknown>)).toEqual(['e', 'f'])
  })
})

describe('formatJson', () => {
  it('格式化输出并保留大整数', () => {
    const result = formatJson('{"id":12345678901234567890,"name":"qizuo"}', { indent: '2' })
    expect(result.error).toBe('')
    expect(result.bigIntCount).toBe(1)
    expect(result.output).toContain('"id": 12345678901234567890')
    expect(result.output).toContain('\n  "name"')
    // 树状视图用的解析结果同样还原成原始数字文本，不暴露占位符
    expect((result.data as { id: string }).id).toBe('12345678901234567890')
  })

  it('压缩输出同样还原大整数', () => {
    expect(formatJson('{"id":9007199254740993}', { minify: true }).output).toBe(
      '{"id":9007199254740993}'
    )
  })

  it('Tab 缩进', () => {
    expect(formatJson('{"a":1}', { indent: 'tab' }).output).toBe('{\n\t"a": 1\n}')
  })

  it('键名排序开关生效', () => {
    expect(formatJson('{"b":1,"a":2}', { sortKeys: true }).output).toBe('{\n  "a": 2,\n  "b": 1\n}')
  })

  it('解析失败时给出报错信息，能定位时带上行列号', () => {
    const result = formatJson('{"a":1,}')
    expect(result.output).toBe('')
    expect(result.error).not.toBe('')
    // 新版 V8 有时省略位置信息，能解析到时必须落在出错的花括号上
    if (result.errorLocation) {
      expect(result.errorLocation.line).toBe(1)
      expect(result.errorLocation.column).toBe(8)
    }
  })

  it('空输入给出提示', () => {
    const result = formatJson('   ')
    expect(result.output).toBe('')
    expect(result.error).toContain('请输入')
  })

  it('重复键只提示不阻断格式化', () => {
    const result = formatJson('{"a":1,"a":2}')
    expect(result.output).toBe('{\n  "a": 2\n}')
    expect(result.duplicates).toEqual([{ key: 'a', path: '$.a', count: 2 }])
  })
})
