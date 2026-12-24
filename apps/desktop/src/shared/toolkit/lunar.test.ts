import { describe, expect, it } from 'vitest'
import { lunarText, solarToLunar } from './lunar'

/**
 * 公历 → 农历转换锚点测试。
 *
 * 锚点可靠性说明：春节/中秋等锚点先对照香港天文台《公历与农历对照表》
 * （hko.gov.hk T20xxc.txt）与 jjonline/calendar.js 参考实现双源核验；
 * 其中任务初稿给的「2026-12-31 = 十一月十四」经核验为**错误锚点**，
 * 天文台与参考实现均确认 2026-12-31 = 农历十一月（冬月）廿三，测试按核验值断言。
 */
function solar(y: number, m: number, d: number): Date {
  return new Date(y, m - 1, d)
}

describe('lunarText 关键锚点', () => {
  it('春节 = 农历正月初一（初一返回月名）', () => {
    expect(lunarText(solar(2024, 2, 10))).toBe('正月')
    expect(lunarText(solar(2025, 1, 29))).toBe('正月')
    expect(lunarText(solar(2026, 2, 17))).toBe('正月')
  })

  it('中秋 = 八月十五', () => {
    expect(lunarText(solar(2025, 10, 6))).toBe('十五')
  })

  it('2026-12-31 = 冬月廿三（经天文台核验的修正锚点）', () => {
    expect(lunarText(solar(2026, 12, 31))).toBe('廿三')
    // 冬月初一 = 2026-12-09，初一显示月名「冬月」
    expect(lunarText(solar(2026, 12, 9))).toBe('冬月')
  })

  it('日名规则：初十/二十/三十/廿五/初三', () => {
    // 2026-12-08 = 十月三十
    expect(lunarText(solar(2026, 12, 8))).toBe('三十')
    // 2026-11-11 = 十月初三
    expect(lunarText(solar(2026, 11, 11))).toBe('初三')
    // 2026-11-09 = 十月初一（月名）、11-14 = 九月廿五
    expect(lunarText(solar(2025, 11, 14))).toBe('廿五')
    expect(lunarText(solar(2026, 11, 18))).toBe('初十')
    expect(lunarText(solar(2026, 11, 27))).toBe('十九')
  })

  it('农历月名：十月/冬月/腊月（初一）', () => {
    // 2026-11-09 = 十月初一、2027-01-08 = 腊月初一
    expect(lunarText(solar(2026, 11, 9))).toBe('十月')
    expect(lunarText(solar(2027, 1, 8))).toBe('腊月')
  })

  it('闰月：2025 闰六月初一显示「闰六月」', () => {
    expect(lunarText(solar(2025, 7, 25))).toBe('闰六月')
    // 闰六月内的日名：2025-07-27 = 闰六月初三
    expect(lunarText(solar(2025, 7, 27))).toBe('初三')
  })
})

describe('solarToLunar 支持范围', () => {
  it('基准日 1900-01-31 = 农历 1900 年正月初一', () => {
    expect(solarToLunar(solar(1900, 1, 31))).toEqual({ year: 1900, month: 1, day: 1, isLeap: false })
    expect(lunarText(solar(1900, 1, 31))).toBe('正月')
  })

  it('早于基准日 / 超出表尾返回 null，lunarText 返回空串不抛错', () => {
    expect(solarToLunar(solar(1900, 1, 30))).toBeNull()
    expect(lunarText(solar(1899, 12, 31))).toBe('')
    // 农历 3000 年一直延续到公历 3001 年 1 月（3001-01-01 仍在农历 3000 年冬月内）
    expect(solarToLunar(solar(3001, 1, 1))?.year).toBe(3000)
    expect(solarToLunar(solar(3001, 2, 15))).toBeNull()
    expect(lunarText(solar(3001, 2, 15))).toBe('')
  })
})
