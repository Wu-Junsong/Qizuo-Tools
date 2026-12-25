import { nextTick } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  BACKLOG_KEY,
  IMPORTANT_KEY,
  STORAGE_KEY,
  addBacklog,
  addImportantDay,
  addSchedule,
  backlog,
  buildMonthGrid,
  buildWeekDays,
  dateKey,
  findUpcoming,
  importantDays,
  isoWeek,
  loadBacklog,
  loadImportantDays,
  loadSchedules,
  parseKey,
  removeBacklog,
  removeSchedule,
  repeatMatches,
  schedules,
  schedulesOn,
  setScheduleAttachments,
  startOfWeek,
  timeToMinutes,
  updateSchedule
} from './calendar-store'

/**
 * calendar-store 纯函数与容错读取测试（dom project：需要 window.localStorage）。
 * 跨窗口同步（storage 事件）也在此覆盖：dispatch 事件后 store 应重读 localStorage。
 */

describe('日期工具', () => {
  it('dateKey 生成 YYYY-MM-DD 且补零', () => {
    expect(dateKey(new Date(2025, 11, 3))).toBe('2025-12-03')
    expect(dateKey(new Date(2025, 0, 9))).toBe('2025-01-09')
  })

  it('parseKey 与 dateKey 互逆（本地时区，月份 0 基）', () => {
    const d = parseKey('2025-12-03')
    expect(d.getFullYear()).toBe(2025)
    expect(d.getMonth()).toBe(11)
    expect(d.getDate()).toBe(3)
    expect(dateKey(parseKey(dateKey(new Date(2026, 5, 15))))).toBe('2026-06-15')
  })

  it('startOfWeek 返回所在周的周一', () => {
    // 2025-12-03 是周三，所在周周一是 12-01
    expect(dateKey(startOfWeek(new Date(2025, 11, 3)))).toBe('2025-12-01')
    // 2025-11-01 是周六，所在周周一是 10-27
    expect(dateKey(startOfWeek(new Date(2025, 10, 1)))).toBe('2025-10-27')
    // 周日归入上一周的周一
    expect(dateKey(startOfWeek(new Date(2025, 11, 7)))).toBe('2025-12-01')
  })

  it('isoWeek 计算 ISO 周数（跨年周归下年第 1 周）', () => {
    expect(isoWeek(new Date(2025, 0, 1))).toBe(1)
    // 2024-12-30（周一）属于 2025 年第 1 周
    expect(isoWeek(new Date(2024, 11, 30))).toBe(1)
    expect(isoWeek(new Date(2025, 11, 29))).toBe(1) // 2026-W01
  })

  it('timeToMinutes 解析 HH:mm，非法输入返回 null', () => {
    expect(timeToMinutes('09:30')).toBe(570)
    expect(timeToMinutes('9:05')).toBe(545)
    expect(timeToMinutes('00:00')).toBe(0)
    expect(timeToMinutes(undefined)).toBeNull()
    expect(timeToMinutes('')).toBeNull()
    expect(timeToMinutes('24:00')).toBeNull()
    expect(timeToMinutes('12:60')).toBeNull()
    expect(timeToMinutes('abc')).toBeNull()
  })
})

describe('月网格生成', () => {
  it('固定 42 格，前后补齐相邻月份', () => {
    const cells = buildMonthGrid(2025, 10, {}, '2025-11-05') // 2025 年 11 月
    expect(cells).toHaveLength(42)
    // 2025-11-01 是周六：网格从周一 2025-10-27 开始
    expect(cells[0]?.key).toBe('2025-10-27')
    expect(cells[0]?.inMonth).toBe(false)
    expect(cells[5]?.key).toBe('2025-11-01')
    expect(cells[5]?.inMonth).toBe(true)
    expect(cells[41]?.key).toBe('2025-12-07')
    expect(cells[41]?.inMonth).toBe(false)
  })

  it('标记今天并回填当日日程', () => {
    const map = { '2025-11-05': [{ id: 'a', text: '写周报' }] }
    const cells = buildMonthGrid(2025, 10, map, '2025-11-05')
    const todayCell = cells.find((c) => c.key === '2025-11-05')
    expect(todayCell?.isToday).toBe(true)
    expect(todayCell?.items).toHaveLength(1)
    expect(todayCell?.items[0]?.text).toBe('写周报')
    const other = cells.find((c) => c.key === '2025-11-06')
    expect(other?.isToday).toBe(false)
    expect(other?.items).toHaveLength(0)
  })
})

describe('周视图七天生成', () => {
  it('以锚点日期所在周（周一开始）生成七天', () => {
    const days = buildWeekDays('2025-12-03', {}, '2025-12-04')
    expect(days.map((d) => d.key)).toEqual([
      '2025-12-01',
      '2025-12-02',
      '2025-12-03',
      '2025-12-04',
      '2025-12-05',
      '2025-12-06',
      '2025-12-07'
    ])
    expect(days[0]?.label).toBe('一')
    expect(days[6]?.label).toBe('日')
    expect(days[3]?.isToday).toBe(true)
  })
})

describe('localStorage 容错读取', () => {
  beforeEach(() => {
    window.localStorage.clear()
    schedules.value = {}
    importantDays.value = []
  })

  it('旧数据无 time 字段容错为全天，非法 time 丢弃', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        '2025-12-01': [
          { id: 'a', text: '全天日程（旧数据）' },
          { id: 'b', text: '有时段', time: '10:30' },
          { id: 'c', text: '非法时间', time: '25:99' },
          { id: 'd', text: '非字符串时间', time: 123 }
        ]
      })
    )
    const map = loadSchedules()
    const list = map['2025-12-01'] ?? []
    expect(list).toHaveLength(4)
    expect(list[0]?.time).toBeUndefined() // 旧数据 → 全天
    expect(list[1]?.time).toBe('10:30')
    expect(list[2]?.time).toBeUndefined()
    expect(list[3]?.time).toBeUndefined()
  })

  it('坏条目逐条丢弃，结构非法返回空', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        '2025-12-01': [{ id: 'ok', text: '有效' }, { text: '缺 id' }, { id: 1, text: 'id 非字符串' }, null, 'str'],
        bad: 'not-an-array'
      })
    )
    const map = loadSchedules()
    expect(map['2025-12-01']).toEqual([{ id: 'ok', text: '有效', time: undefined }])
    expect(map.bad).toBeUndefined()

    window.localStorage.setItem(STORAGE_KEY, '[1,2,3]') // 顶层不是对象
    expect(loadSchedules()).toEqual({})
  })

  it('JSON 损坏返回空数据而不抛错', () => {
    window.localStorage.setItem(STORAGE_KEY, '{oops')
    expect(loadSchedules()).toEqual({})
    window.localStorage.setItem(IMPORTANT_KEY, '{oops')
    expect(loadImportantDays()).toEqual([])
  })

  it('重要日条目校验 dateKey/mode，非法丢弃', () => {
    window.localStorage.setItem(
      IMPORTANT_KEY,
      JSON.stringify([
        { id: 'a', text: '生日', dateKey: '2026-03-01', mode: 'countdown' },
        { id: 'b', text: '日期非法', dateKey: '2026/03/01', mode: 'countup' },
        { id: 'c', text: '模式非法', dateKey: '2026-03-01', mode: 'daily' },
        { id: 'd', dateKey: '2026-03-01', mode: 'countup' }, // 缺文本
        { id: 1, text: 'id 非字符串', dateKey: '2026-03-01', mode: 'countup' }
      ])
    )
    expect(loadImportantDays()).toEqual([{ id: 'a', text: '生日', dateKey: '2026-03-01', mode: 'countdown' }])
  })
})

describe('日程增删', () => {
  beforeEach(() => {
    window.localStorage.clear()
    schedules.value = {}
  })

  it('添加带时间/不带时间的日程并写回 localStorage', async () => {
    const withTime = addSchedule('2025-12-03', '站会', '09:30')
    const allDay = addSchedule('2025-12-03', '写周报')
    expect(withTime).toMatchObject({ text: '站会', time: '09:30' })
    expect(allDay).toMatchObject({ text: '写周报' })
    await nextTick() // 持久化由深度 watcher 异步完成
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}')
    expect(stored['2025-12-03']).toHaveLength(2)
  })

  it('空文本拒绝添加', () => {
    expect(addSchedule('2025-12-03', '   ')).toBeNull()
    expect(schedules.value['2025-12-03']).toBeUndefined()
  })

  it('删除全部日程后清理空键', async () => {
    const a = addSchedule('2025-12-03', 'A')
    const b = addSchedule('2025-12-03', 'B')
    removeSchedule('2025-12-03', a?.id ?? '')
    expect(schedules.value['2025-12-03']).toHaveLength(1)
    removeSchedule('2025-12-03', b?.id ?? '')
    expect(schedules.value['2025-12-03']).toBeUndefined()
    await nextTick()
    // happy-dom 的 getItem 空值返回 null，兜底成空串比较
    expect(window.localStorage.getItem(STORAGE_KEY) ?? '').not.toContain('2025-12-03')
  })
})

describe('重要日操作', () => {
  beforeEach(() => {
    window.localStorage.clear()
    importantDays.value = []
  })

  it('addImportantDay 空文本/非法日期拒绝，正常添加并持久化', async () => {
    expect(addImportantDay('  ', '2026-03-01', 'countdown')).toBeNull()
    expect(addImportantDay('生日', '2026/03/01', 'countdown')).toBeNull()
    const item = addImportantDay('生日', '2026-03-01', 'countdown')
    expect(item).toMatchObject({ text: '生日', dateKey: '2026-03-01', mode: 'countdown' })
    await nextTick() // 持久化由深度 watcher 异步完成
    const stored = JSON.parse(window.localStorage.getItem(IMPORTANT_KEY) ?? '[]')
    expect(stored).toHaveLength(1)
  })
})

describe('待规划事项', () => {
  beforeEach(() => {
    window.localStorage.clear()
    backlog.value = []
  })

  it('addBacklog 空文本拒绝、正常添加并持久化', async () => {
    expect(addBacklog('   ')).toBeNull()
    expect(backlog.value).toHaveLength(0)
    const item = addBacklog('整理相册')
    expect(item).toMatchObject({ text: '整理相册' })
    await nextTick() // 持久化由深度 watcher 异步完成
    const stored = JSON.parse(window.localStorage.getItem(BACKLOG_KEY) ?? '[]')
    expect(stored).toHaveLength(1)
    expect(stored[0]?.text).toBe('整理相册')
  })

  it('removeBacklog 删除指定条目', () => {
    const a = addBacklog('A') ?? { id: '', text: '' }
    addBacklog('B')
    removeBacklog(a.id)
    expect(backlog.value.map((b) => b.text)).toEqual(['B'])
  })

  it('坏数据逐条丢弃，结构非法/JSON 损坏返回空', () => {
    window.localStorage.setItem(
      BACKLOG_KEY,
      JSON.stringify([{ id: 'ok', text: '有效' }, { text: '缺 id' }, { id: 2, text: 'id 非字符串' }, null, 42])
    )
    expect(loadBacklog()).toEqual([{ id: 'ok', text: '有效' }])
    window.localStorage.setItem(BACKLOG_KEY, '{"bad":1}')
    expect(loadBacklog()).toEqual([])
    window.localStorage.setItem(BACKLOG_KEY, '{oops')
    expect(loadBacklog()).toEqual([])
  })

  it('收到待规划 storage 事件后重读（模拟挂件窗口写入）', () => {
    window.localStorage.setItem(BACKLOG_KEY, JSON.stringify([{ id: 'b1', text: '来自挂件的待规划' }]))
    window.dispatchEvent(new StorageEvent('storage', { key: BACKLOG_KEY, storageArea: window.localStorage }))
    expect(backlog.value).toEqual([{ id: 'b1', text: '来自挂件的待规划' }])
  })
})

describe('重复规则与展开', () => {
  it('repeatMatches：各规则只在对应日期出现，且不早于主条目日期', () => {
    // 每天：master 之后每天都出现
    expect(repeatMatches('daily', '2025-12-01', '2025-12-05')).toBe(true)
    expect(repeatMatches('daily', '2025-12-01', '2025-11-30')).toBe(false)
    // 每周：同周几（2025-12-01 与 12-08 都是周一）
    expect(repeatMatches('weekly', '2025-12-01', '2025-12-08')).toBe(true)
    expect(repeatMatches('weekly', '2025-12-01', '2025-12-03')).toBe(false)
    // 每月：同几号
    expect(repeatMatches('monthly', '2025-12-15', '2026-01-15')).toBe(true)
    expect(repeatMatches('monthly', '2025-12-15', '2026-01-16')).toBe(false)
    // 每年：同月同日
    expect(repeatMatches('yearly', '2024-02-29', '2028-02-29')).toBe(true)
    expect(repeatMatches('yearly', '2024-02-29', '2025-03-01')).toBe(false) // 平年无 2/29 自然跳过
    // 不重复：仅当天
    expect(repeatMatches('none', '2025-12-01', '2025-12-01')).toBe(true)
    expect(repeatMatches('none', '2025-12-01', '2025-12-02')).toBe(false)
  })

  it('schedulesOn：直存条目 + 重复主条目展开副本（带 originKey）', () => {
    const map = {
      '2025-12-01': [{ id: 'm', text: '周一晨会', time: '09:00', repeat: 'weekly' as const }],
      '2025-12-03': [{ id: 'd', text: '当天日程' }]
    }
    // 2025-12-08 也是周一：展开副本出现，originKey 指向主条目日期
    const on8 = schedulesOn(map, '2025-12-08')
    expect(on8).toHaveLength(1)
    expect(on8[0]?.id).toBe('m')
    expect(on8[0]?.originKey).toBe('2025-12-01')
    // 主条目当天不重复出现（direct 已含），普通日程不展开
    const on1 = schedulesOn(map, '2025-12-01')
    expect(on1.filter((i) => i.id === 'm')).toHaveLength(1)
    const on3 = schedulesOn(map, '2025-12-03')
    expect(on3.map((i) => i.id)).toEqual(['d'])
    // 周二（12-02）无任何日程
    expect(schedulesOn(map, '2025-12-02')).toHaveLength(0)
  })

  it('月/周视图按重复展开回填日程', () => {
    const map = { '2025-11-03': [{ id: 'm', text: '每天站会', time: '09:00', repeat: 'daily' as const }] }
    const cells = buildMonthGrid(2025, 10, map, '2025-11-05')
    const cell = cells.find((c) => c.key === '2025-11-05')
    expect(cell?.items[0]?.text).toBe('每天站会')
    expect(cell?.items[0]?.originKey).toBe('2025-11-03')
    const days = buildWeekDays('2025-12-03', { '2025-12-01': [{ id: 'w', text: '周会', repeat: 'weekly' as const }] }, '2025-12-04')
    // 2025-12-01 与 12-08 都是周一；本窗口只含 12-01
    expect(days[0]?.items[0]?.text).toBe('周会')
    expect(days[2]?.items).toHaveLength(0)
  })

  it('findUpcoming：重复日程按今天的出现判定，出现日期作为 dateKey', () => {
    const map = { '2025-12-01': [{ id: 'm', text: '每天站会', time: '09:00', repeat: 'daily' as const }] }
    const now = new Date(2026, 2, 10, 8, 58) // 2026-03-10 08:58，9:00 站会前 2 分钟
    const ev = findUpcoming(map, 30, now)
    expect(ev?.dateKey).toBe('2026-03-10')
    expect(ev?.minutesUntil).toBeCloseTo(2, 5)
    // leadOf 限制逐条提前量：lead=1 时 2 分钟后才开始 → 不命中
    expect(findUpcoming(map, 30, now, () => 1)).toBeNull()
  })
})

describe('日程扩展字段（说明/重复/提醒/附件元数据）', () => {
  beforeEach(() => {
    window.localStorage.clear()
    schedules.value = {}
  })

  it('addSchedule / updateSchedule 携带扩展字段，repeat=none 不落盘', () => {
    const item = addSchedule('2025-12-03', '评审', '10:00', '11:00', {
      desc: '带上原型稿',
      repeat: 'weekly',
      lead: 10,
      important: false,
      attachments: [{ name: 'a.pdf', size: 123 }]
    })
    expect(item).toMatchObject({ desc: '带上原型稿', repeat: 'weekly', lead: 10, important: false })
    expect(item?.attachments).toEqual([{ name: 'a.pdf', size: 123 }])
    const plain = addSchedule('2025-12-03', '不重复', '12:00', undefined, { repeat: 'none', desc: '' })
    expect(plain?.repeat).toBeUndefined()
    expect(plain?.desc).toBeUndefined()

    updateSchedule('2025-12-03', item?.id ?? '', '评审改期', '14:00', undefined, {
      desc: '改期了',
      repeat: 'none',
      lead: 0,
      important: true
    })
    const updated = schedules.value['2025-12-03']?.find((i) => i.id === item?.id)
    expect(updated).toMatchObject({ text: '评审改期', time: '14:00', endTime: undefined, desc: '改期了' })
    expect(updated?.repeat).toBeUndefined()
    expect(updated?.lead).toBe(0)
    expect(updated?.important).toBe(true)
    // 未传 attachments 时整体替换为空
    expect(updated?.attachments).toBeUndefined()
  })

  it('setScheduleAttachments 只更新附件元数据', () => {
    const item = addSchedule('2025-12-03', 'A') ?? { id: '', text: '' }
    setScheduleAttachments('2025-12-03', item.id, [{ name: 'x.txt', size: 5 }])
    expect(schedules.value['2025-12-03']?.[0]?.attachments).toEqual([{ name: 'x.txt', size: 5 }])
    setScheduleAttachments('2025-12-03', item.id, [])
    expect(schedules.value['2025-12-03']?.[0]?.attachments).toBeUndefined()
  })

  it('loadSchedules 容错新字段：非法值丢弃，不阻断整条读取', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        '2025-12-01': [
          {
            id: 'a',
            text: '合法',
            desc: '说明',
            repeat: 'weekly',
            lead: 15,
            important: true,
            attachments: [{ name: 'a.png', size: 1 }, { bad: true }]
          },
          { id: 'b', text: '非法值', desc: 123, repeat: 'hourly', lead: 'x', important: 'yes', attachments: 'no' },
          { id: 'c', text: '超限 lead', lead: 9999 }
        ]
      })
    )
    const list = loadSchedules()['2025-12-01'] ?? []
    expect(list[0]?.desc).toBe('说明')
    expect(list[0]?.repeat).toBe('weekly')
    expect(list[0]?.lead).toBe(15)
    expect(list[0]?.important).toBe(true)
    expect(list[0]?.attachments).toEqual([{ name: 'a.png', size: 1 }])
    expect(list[1]?.desc).toBeUndefined()
    expect(list[1]?.repeat).toBeUndefined()
    expect(list[1]?.lead).toBeUndefined()
    expect(list[1]?.important).toBeUndefined()
    expect(list[1]?.attachments).toBeUndefined()
    expect(list[2]?.lead).toBeUndefined()
  })
})

describe('跨窗口 storage 同步', () => {
  beforeEach(() => {
    window.localStorage.clear()
    schedules.value = {}
    importantDays.value = []
  })

  it('收到 storage 事件后重读共享数据（模拟挂件窗口写入）', () => {
    // 另一个窗口（挂件）写入 localStorage 并广播 storage 事件
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ '2030-01-01': [{ id: 'x', text: '来自挂件的日程' }] })
    )
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, storageArea: window.localStorage }))
    expect(schedules.value['2030-01-01']?.[0]?.text).toBe('来自挂件的日程')
  })

  it('收到重要日 storage 事件后重读重要日', () => {
    window.localStorage.setItem(
      IMPORTANT_KEY,
      JSON.stringify([{ id: 'i1', text: '挂件重要日', dateKey: '2030-05-01', mode: 'countup' }])
    )
    window.dispatchEvent(new StorageEvent('storage', { key: IMPORTANT_KEY, storageArea: window.localStorage }))
    expect(importantDays.value).toEqual([{ id: 'i1', text: '挂件重要日', dateKey: '2030-05-01', mode: 'countup' }])
  })

  it('无关 key 的事件不触发重读', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ '2030-02-02': [{ id: 'y', text: '不应被读到' }] }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'other-key', storageArea: window.localStorage }))
    expect(schedules.value['2030-02-02']).toBeUndefined()
  })
})
