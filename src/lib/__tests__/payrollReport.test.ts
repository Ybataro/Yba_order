import { describe, expect, it } from 'vitest'
import { emptyProfileData, type PayProfile, type Slip, type Unit } from '../payroll'
import { groupPeople, monthlyCost, personYears, salaryChanges, tenureText, yearOverYear } from '../payrollReport'

// 測試用假資料，非任何員工
const TODAY = '2026-12-24'
const profile = (id: string, name: string, unit: Unit, hireDate: string, leaveDate = ''): PayProfile => ({
  id, staffId: null, fullName: name, unit, sortOrder: 0, data: { ...emptyProfileData(), hireDate, leaveDate },
})
const slip = (gross: number, extra: Partial<Slip> = {}, employer = 0): Slip => ({
  earnings: [], deductions: [], gross, totalDeductions: 0, net: gross, insured: 0,
  employer: { labor: 0, health: 0, pension: 0, total: employer }, warnings: [], ...extra,
})
const rec = (month: string, unit: Unit, s: Slip, profile_id = 'p') => ({ month, profile_id, unit, slip: s })

describe('人員總表：同一個人轉店只算一個人，在職／離職要分得清楚', () => {
  const people = groupPeople([
    profile('a1', '甲', 'lehua', '2023-03-01', '2024-06-30'),
    profile('a2', '甲', 'kitchen', '2024-07-01'), // 甲轉到央廚，目前在職
    profile('b1', '乙', 'lehua', '2022-01-01', '2024-12-31'),
    profile('c1', '丙', 'xingnan', '2025-03-01', '2027-01-31'), // 已預填未來離職日，今天仍在職
  ], TODAY)
  const byName = (n: string) => people.find((p) => p.name === n)!

  it('轉店的人合成一筆：目前單位是最新那家、待過的單位照時間排、最早到職日', () => {
    expect(people).toHaveLength(3)
    expect(byName('甲')).toMatchObject({ unit: 'kitchen', units: ['lehua', 'kitchen'], hireDate: '2023-03-01', active: true, leaveDate: '' })
    expect(byName('甲').profileIds).toEqual(['a1', 'a2'])
  })
  it('離職日已過＝已離職，帶最後離職日；離職日還沒到＝仍在職', () => {
    expect(byName('乙')).toMatchObject({ active: false, leaveDate: '2024-12-31', unit: 'lehua' })
    expect(byName('丙').active).toBe(true)
  })
})

describe('年資文字：離職日當天仍算在職', () => {
  it('整年與月數', () => {
    expect(tenureText('2024-03-24', '', '2026-12-24')).toBe('2 年 9 個月')
    expect(tenureText('2024-03-24', '', '2026-03-23')).toBe('2 年') // 到職日的前一天剛好滿兩年
    expect(tenureText('2024-03-24', '', '2026-03-22')).toBe('1 年 11 個月') // 再早一天還差一天
  })
  it('月初到職、月底離職＝剛好整月數，不會少算一個月', () => {
    expect(tenureText('2024-01-01', '2024-06-30', TODAY)).toBe('6 個月')
    expect(tenureText('2025-03-24', '2026-03-23', TODAY)).toBe('1 年')
  })
  it('未滿一個月、沒填到職日', () => {
    expect(tenureText('2026-12-10', '', TODAY)).toBe('未滿 1 個月')
    expect(tenureText('', '', TODAY)).toBe('—')
  })
})

describe('人事成本報表：應付合計與公司負擔按月、按單位加總', () => {
  const records = [
    rec('2025-01', 'lehua', slip(30000, {}, 3000), 'a'), rec('2025-01', 'lehua', slip(20000, {}, 2000), 'b'),
    rec('2025-01', 'kitchen', slip(40000, {}, 4000), 'c'),
    rec('2025-02', 'lehua', slip(30000, {}, 3000), 'a'),
    rec('2026-01', 'lehua', slip(33000, {}, 3300), 'a'), rec('2026-01', 'kitchen', slip(44000, {}, 4400), 'c'),
    rec('2026-03', 'lehua', slip(33000), 'a'), // 2025-03 沒有資料
  ]
  it('全部單位：同月加總、人數照薪資單張數；單一單位只算該單位', () => {
    expect(monthlyCost(records, 2025, 'all')[0]).toEqual({ month: '2025-01', people: 3, gross: 90000, employer: 9000 })
    expect(monthlyCost(records, 2025, 'lehua')[0]).toEqual({ month: '2025-01', people: 2, gross: 50000, employer: 5000 })
  })
  it('沒有薪資單的月份不列，也不會混進別的年度', () => {
    expect(monthlyCost(records, 2025, 'all').map((l) => l.month)).toEqual(['2025-01', '2025-02'])
    expect(monthlyCost(records, 2024, 'all')).toEqual([])
  })
  it('與去年同期比：只比兩年都有的月份（2026 只有 1、3 月，去年只有 1、2 月 → 只比 1 月）', () => {
    expect(yearOverYear(records, 2026, 'all')).toEqual({ months: 1, current: 77000, previous: 90000, pct: -14 })
  })
  it('去年完全沒有資料 → 回傳 null，不會除以零', () => {
    expect(yearOverYear(records, 2025, 'all')).toBeNull()
  })
})

describe('個人薪資歷程', () => {
  it('年度合計：新的年度在前，月數、應付、實領分開加', () => {
    const rows = [
      rec('2025-11', 'lehua', slip(30000, { net: 28000 })), rec('2025-12', 'lehua', slip(31000, { net: 29000 })),
      rec('2026-01', 'lehua', slip(32000, { net: 30000 })),
    ]
    expect(personYears(rows)).toEqual([
      { year: 2026, months: 1, gross: 32000, net: 30000 },
      { year: 2025, months: 2, gross: 61000, net: 57000 },
    ])
  })
  const withBase = (base: number, insured: number) => slip(base, { insured, earnings: [{ label: '本薪', amount: base }] })
  it('調薪、換投保級距的當月會被標出來；沒變就不標', () => {
    const rows = [rec('2026-02', 'lehua', withBase(30000, 30300)), rec('2026-03', 'lehua', withBase(31000, 31800)), rec('2026-04', 'lehua', withBase(31000, 31800))]
    expect(salaryChanges(rows)).toEqual({ '2026-03': ['投保薪資 30,300→31,800', '本薪 30,000→31,000'] })
  })
  it('中間隔了月份（例如留停）不比較，避免把空窗當成調薪', () => {
    expect(salaryChanges([rec('2026-01', 'lehua', withBase(30000, 30300)), rec('2026-04', 'lehua', withBase(32000, 31800))])).toEqual({})
  })
  it('投保薪資為 0（沒投保）不算變動', () => {
    expect(salaryChanges([rec('2026-01', 'lehua', withBase(30000, 0)), rec('2026-02', 'lehua', withBase(30000, 30300))])).toEqual({})
  })
})
