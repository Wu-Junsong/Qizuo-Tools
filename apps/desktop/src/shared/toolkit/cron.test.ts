import { describe, expect, it } from 'vitest'
import {
  CRON_PRESETS,
  buildCronExpression,
  describeCron,
  nextCronDates,
  nextRuns,
  parseCronExpression,
  validateCron,
  type CronBuilderOptions
} from './cron'

const base: CronBuilderOptions = {
  frequency: 'daily',
  interval: 5,
  minute: 30,
  hour: 9,
  weekdays: [1, 3, 5],
  dayOfMonth: 15
}

describe('buildCronExpression', () => {
  it('每 N 分钟', () => {
    expect(buildCronExpression({ ...base, frequency: 'minute', interval: 5 })).toBe('*/5 * * * *')
  })

  it('每 N 小时', () => {
    expect(buildCronExpression({ ...base, frequency: 'hour', interval: 2 })).toBe('30 */2 * * *')
  })

  it('每天定时', () => {
    expect(buildCronExpression({ ...base, frequency: 'daily' })).toBe('30 9 * * *')
  })

  it('每周多选星期（自动排序）', () => {
    expect(buildCronExpression({ ...base, frequency: 'weekly', weekdays: [5, 1, 3] })).toBe(
      '30 9 * * 1,3,5'
    )
  })

  it('每周未选时默认周一', () => {
    expect(buildCronExpression({ ...base, frequency: 'weekly', weekdays: [] })).toBe('30 9 * * 1')
  })

  it('每月指定日期', () => {
    expect(buildCronExpression({ ...base, frequency: 'monthly' })).toBe('30 9 15 * *')
  })

  it('非法间隔按 1 处理', () => {
    expect(buildCronExpression({ ...base, frequency: 'minute', interval: 0 })).toBe('*/1 * * * *')
  })
})

describe('validateCron', () => {
  it('合法表达式通过', () => {
    expect(validateCron('0 9 * * 1-5').valid).toBe(true)
  })

  it('空表达式不合法', () => {
    expect(validateCron('  ').valid).toBe(false)
  })

  it('段数不对给出提示', () => {
    const r = validateCron('0 9 * *')
    expect(r.valid).toBe(false)
    expect(r.error).toContain('段')
  })

  it('非法内容不合法', () => {
    expect(validateCron('bad expr here now').valid).toBe(false)
  })
})

describe('describeCron', () => {
  it('生成中文描述', () => {
    const text = describeCron('0 9 * * 1-5')
    expect(text.length).toBeGreaterThan(0)
    expect(text).toContain('09:00')
  })

  it('非法表达式返回空串', () => {
    expect(describeCron('not a cron')).toBe('')
  })
})

describe('nextRuns', () => {
  it('返回未来若干次执行时间', () => {
    const runs = nextRuns('0 9 * * *', 3, new Date('2026-03-10T12:00:00'))
    expect(runs).toHaveLength(3)
    expect(runs[0]).toMatch(/^\d{4}-\d{2}-\d{2} 09:00:00$/)
  })

  it('非法表达式返回空数组', () => {
    expect(nextRuns('nope', 3)).toEqual([])
  })
})

describe('CRON_PRESETS', () => {
  it('全部预设都是合法表达式', () => {
    for (const p of CRON_PRESETS) {
      expect(validateCron(p.expr).valid, `${p.label} → ${p.expr}`).toBe(true)
    }
  })
})

describe('parseCronExpression', () => {
  it('解析 5 段表达式', () => {
    const f = parseCronExpression('0 9 * * 1-5')
    expect(f).not.toBeNull()
    expect([...(f?.minutes ?? [])]).toEqual([0])
    expect([...(f?.hours ?? [])]).toEqual([9])
    expect(f?.domRestricted).toBe(false)
    expect(f?.dowRestricted).toBe(true)
  })

  it('解析步长与列表', () => {
    const f = parseCronExpression('*/15 0,12 1-3 * *')
    expect([...(f?.minutes ?? [])]).toEqual([0, 15, 30, 45])
    expect([...(f?.hours ?? [])]).toEqual([0, 12])
    expect([...(f?.daysOfMonth ?? [])]).toEqual([1, 2, 3])
  })

  it('周日可用 0 或 7 表示', () => {
    const a = parseCronExpression('0 0 * * 0')
    const b = parseCronExpression('0 0 * * 7')
    expect([...(a?.daysOfWeek ?? [])]).toEqual([...(b?.daysOfWeek ?? [])])
  })

  it('支持英文月份与星期', () => {
    const f = parseCronExpression('0 0 * JAN MON')
    expect([...(f?.months ?? [])]).toEqual([1])
    expect([...(f?.daysOfWeek ?? [])]).toEqual([1])
  })

  it('支持 6 段（含秒）', () => {
    const f = parseCronExpression('30 0 9 * * *')
    expect([...(f?.seconds ?? [])]).toEqual([30])
  })

  it('支持 @daily 别名', () => {
    expect(parseCronExpression('@daily')).not.toBeNull()
  })

  it('越界或格式错误返回 null', () => {
    expect(parseCronExpression('99 * * * *')).toBeNull()
    expect(parseCronExpression('* * * * 9')).toBeNull()
    expect(parseCronExpression('a b c d e')).toBeNull()
    expect(parseCronExpression('0 9 * *')).toBeNull()
  })
})

describe('nextCronDates', () => {
  it('每天 09:00 的下一次执行', () => {
    const runs = nextCronDates('0 9 * * *', 1, new Date('2026-03-10T12:00:00'))
    expect(runs).toHaveLength(1)
    expect(runs[0]?.getHours()).toBe(9)
    expect(runs[0]?.getDate()).toBe(11)
  })

  it('每隔 15 分钟', () => {
    const runs = nextCronDates('*/15 * * * *', 3, new Date('2026-03-10T12:07:00'))
    expect(runs.map((d) => d.getMinutes())).toEqual([15, 30, 45])
  })

  it('每周一 09:00 只在周一触发', () => {
    const runs = nextCronDates('0 9 * * 1', 2, new Date('2026-03-10T12:00:00'))
    expect(runs).toHaveLength(2)
    for (const r of runs) expect(r.getDay()).toBe(1)
  })

  it('每月 1 号', () => {
    const runs = nextCronDates('0 0 1 * *', 2, new Date('2026-03-10T12:00:00'))
    expect(runs[0]?.getDate()).toBe(1)
    expect(runs[0]?.getMonth()).toBe(3)
    expect(runs[1]?.getMonth()).toBe(4)
  })

  it('日与周同时限定时取「或」', () => {
    const runs = nextCronDates('0 0 13 * 5', 3, new Date('2026-03-10T12:00:00'))
    const days = runs.map((d) => `${d.getMonth() + 1}/${d.getDate()}`)
    expect(days).toContain('3/13')
    expect(days.some((d) => d.endsWith('/13') || d.endsWith('/20'))).toBe(true)
  })

  it('非法表达式返回空数组', () => {
    expect(nextCronDates('bad', 3)).toEqual([])
  })
})
