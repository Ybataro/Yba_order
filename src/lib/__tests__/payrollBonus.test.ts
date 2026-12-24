import { describe, expect, it } from 'vitest'
import { bonusLabel, bonusMonths, defaultPositionCoef, planBonusPayout, serviceYears, suggestBonus, SENIORITY_CAP_YEARS, withBonus } from '../payrollBonus'

// 測試用假資料，非任何員工
describe('年度在職月數：決定年終獎金的比例，月中到職不能算整月', () => {
  it('全年在職＝12 個月；沒填到職日也算全年', () => {
    expect(bonusMonths(2025, '2020-03-01', '')).toBe(12)
    expect(bonusMonths(2025, '', '')).toBe(12)
  })
  it('7/1 到職＝6 個月；離職日當天仍算在職', () => {
    expect(bonusMonths(2025, '2025-07-01', '')).toBe(6)
    expect(bonusMonths(2025, '2020-01-01', '2025-06-30')).toBe(6)
  })
  it('年度前離職＝0、年度後才到職＝0', () => {
    expect(bonusMonths(2025, '2020-01-01', '2024-12-31')).toBe(0)
    expect(bonusMonths(2025, '2026-01-01', '')).toBe(0)
  })
})

describe('年資：整年算，到年底為止', () => {
  it('2014/8 到職，到 2025 年底＝11 年（11 年 4 個月）', () => expect(serviceYears(2025, '2014-08-01')).toBe(11))
  it('年底才滿一年的人算 1 年；未滿一年＝0', () => {
    expect(serviceYears(2025, '2024-12-15')).toBe(1)
    expect(serviceYears(2025, '2025-03-24')).toBe(0)
  })
  it('沒填到職日＝0，不會算出負數', () => {
    expect(serviceYears(2025, '')).toBe(0)
    expect(serviceYears(2025, '2030-01-01')).toBe(0)
  })
})

describe('職位係數預設', () => {
  it.each([
    ['工讀生', 'monthly', '2025-01-01', 0.1],
    ['', 'hourly', '', 0.1], // 時薪且沒到職日＝兼職
    ['', 'hourly', '2014-06-01', 1], // 長年時薪的正職不是兼職
    ['副店長', 'monthly', '2025-05-20', 1.2],
    ['副領班', 'monthly', '2023-05-15', 1.2],
    ['', 'monthly', '2024-01-15', 1],
  ] as const)('%s／%s／%s → %s', (title, payType, hire, expected) => {
    expect(defaultPositionCoef(title, payType, hire)).toBe(expected)
  })
})

describe('依比例分配建議金額', () => {
  const full = { months: 12, years: 0, pos: 1, perf: 1 }
  it('條件相同 → 平分；金額加總等於總額', () => {
    const r = suggestBonus(100000, [full, full, full, full], 5)
    expect(r).toEqual([25000, 25000, 25000, 25000])
  })
  it('在職月數減半 → 只拿一半；職位係數 2 → 拿兩倍', () => {
    const [half, whole] = suggestBonus(90000, [{ ...full, months: 6 }, full], 0)
    expect(whole).toBe(half * 2)
    const [one, two] = suggestBonus(90000, [full, { ...full, pos: 2 }], 0)
    expect(two).toBe(one * 2)
  })
  it('年資每年加成，但最多算到上限年數', () => {
    const [junior, ten, thirty] = suggestBonus(300000, [full, { ...full, years: SENIORITY_CAP_YEARS }, { ...full, years: 30 }], 10)
    expect(ten).toBeGreaterThan(junior)
    expect(thirty).toBe(ten)
  })
  it('表現係數 0 ＝ 不發（離職者預設用法），總額分給其他人', () => {
    expect(suggestBonus(60000, [full, { ...full, perf: 0 }, full], 5)).toEqual([30000, 0, 30000])
  })
  it('全部權重為 0 時不會除以零', () => {
    expect(suggestBonus(60000, [{ ...full, perf: 0 }], 5)).toEqual([0])
    expect(suggestBonus(60000, [], 5)).toEqual([])
  })
})

describe('年終獎金寫入當月薪資加項：不能漏發、重發、蓋到鎖定月份', () => {
  const t = (id: string, name: string, unit = 'lehua', extra: object = {}) => ({ id, name, unit, locked: false, adjustments: [], ...extra })
  const label = bonusLabel(2026)

  it('姓名＋單位相符的人列入待寫入；金額 0 的不寫', () => {
    const r = planBonusPayout(2026, [
      { unit: 'lehua', name: '甲', amount: 30000 }, { unit: 'lehua', name: '乙', amount: 0 },
    ], [t('a', '甲'), t('b', '乙')])
    expect(r.pending).toEqual([{ id: 'a', name: '甲', amount: 30000 }])
    expect(r.skipped).toEqual([])
  })
  it('跨店的人：單位對不上但姓名只有一人 → 仍寫入；同名兩人又對不上單位 → 不猜，列入略過', () => {
    expect(planBonusPayout(2026, [{ unit: 'kitchen', name: '甲', amount: 1 }], [t('a', '甲', 'lehua')]).pending).toHaveLength(1)
    const r = planBonusPayout(2026, [{ unit: 'kitchen', name: '甲', amount: 1 }], [t('a', '甲', 'lehua'), t('b', '甲', 'xingnan')])
    expect(r.pending).toEqual([])
    expect(r.skipped).toEqual([{ name: '甲', amount: 1, reason: '不在本月名單' }])
  })
  it('已離職、不在本月名單的人列入略過，不會被默默吞掉', () => {
    expect(planBonusPayout(2026, [{ unit: 'lehua', name: '離職者', amount: 5000 }], [t('a', '甲')]).skipped)
      .toEqual([{ name: '離職者', amount: 5000, reason: '不在本月名單' }])
  })
  it('已鎖定的月份不寫入', () => {
    const r = planBonusPayout(2026, [{ unit: 'lehua', name: '甲', amount: 1 }], [t('a', '甲', 'lehua', { locked: true })])
    expect(r.pending).toEqual([])
    expect(r.skipped[0].reason).toBe('已鎖定')
  })
  it('已寫入且金額相同 → 不重複；金額改過 → 重新列入待寫入', () => {
    const done = { adjustments: [{ label, amount: 30000 }] }
    expect(planBonusPayout(2026, [{ unit: 'lehua', name: '甲', amount: 30000 }], [t('a', '甲', 'lehua', done)])).toMatchObject({ pending: [], written: 1 })
    expect(planBonusPayout(2026, [{ unit: 'lehua', name: '甲', amount: 35000 }], [t('a', '甲', 'lehua', done)]).pending).toHaveLength(1)
  })
  it('寫入時覆蓋同名項目、保留其他加項（重複套用不會疊加成兩筆）', () => {
    const input = { adjustments: [{ label, amount: 30000 }, { label: '全勤獎金', amount: 500 }] }
    expect(withBonus(input, 2026, 35000).adjustments).toEqual([{ label: '全勤獎金', amount: 500 }, { label, amount: 35000 }])
  })
})
