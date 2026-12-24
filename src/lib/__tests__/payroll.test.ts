import { describe, expect, it } from 'vitest'
import {
  computeSlip, emptyInput, emptyProfileData, employedDays, leaveDaysInMonth, leaveYearToDate, parseGrades, premiums, ratesFor, shiftMonth, unitTotals,
  type MonthInput, type PayProfile, type ProfileData, type Rates, type RateVersion,
} from '../payroll'
import sql from '../../../supabase/migrations/20261218010000_payroll.sql?raw'
import { remainingDays } from '../leave'

const R2026: Rates = {
  laborOrdinaryPct: 11.5, laborEmploymentPct: 1, laborEmployeeShare: 0.2, laborEmployerShare: 0.7,
  healthPct: 5.17, healthEmployeeShare: 0.3, healthEmployerShare: 0.6, healthAvgDependents: 1.56,
  pensionEmployerPct: 6, minMonthlyWage: 29500, minHourlyWage: 196,
}
const R2027: Rates = { ...R2026, laborOrdinaryPct: 12, minMonthlyWage: 30900, minHourlyWage: 205 }

// 測試用假資料（非任何員工的薪資）
const profile = (data: Partial<ProfileData>): PayProfile => ({
  id: 't', staffId: null, fullName: '測試', unit: 'kitchen', sortOrder: 0,
  data: { ...emptyProfileData(), ...data },
})
const input = (i: Partial<MonthInput>): MonthInput => ({ ...emptyInput(), ...i })
const monthly = profile({
  baseSalary: 36000, fullAttendance: 1500,
  allowances: [{ name: '職務加給', amount: 4500, inBase: true }, { name: '交通津貼', amount: 1000, inBase: false }],
})
// 加班基數 = 36000 + 1500 + 4500 = 42000 → 時薪基準 175
const amountOf = (lines: { label: string; amount: number }[], label: string) => lines.find((l) => l.label === label)?.amount

describe('勞健保級距金額須與官方分級表一致', () => {
  it.each([
    // 級距, 勞保自付, 健保自付, 勞保公司, 健保公司, 勞退
    [45800, 1145, 710, 4008, 2216, 2748],
    [42000, 1050, 651, 3675, 2032, 2520],
    [38200, 955, 592, 3342, 1849, 2292],
    [34800, 870, 540, 3045, 1684, 2088],
  ])('2026 級距 %i', (grade, labor, health, laborCo, healthCo, pension) => {
    const fee = premiums({ laborGrade: grade, healthGrade: grade, pensionGrade: grade, dependents: 0, pensionSelfPct: 0 }, R2026)
    expect([fee.laborEmployee, fee.healthEmployee, fee.laborEmployer, fee.healthEmployer, fee.pensionEmployer])
      .toEqual([labor, health, laborCo, healthCo, pension])
  })

  it('2027 勞保費率調為 13% 後自動反映', () => {
    const fee = premiums({ laborGrade: 45800, healthGrade: 0, pensionGrade: 0, dependents: 0, pensionSelfPct: 0 }, R2027)
    expect([fee.laborEmployee, fee.laborEmployer]).toEqual([1191, 4168])
  })

  it('健保自付按眷屬人數加計，最多 3 口', () => {
    const base = { laborGrade: 0, healthGrade: 42000, pensionGrade: 0, pensionSelfPct: 0 }
    expect(premiums({ ...base, dependents: 1 }, R2026).healthEmployee).toBe(1302)
    expect(premiums({ ...base, dependents: 5 }, R2026).healthEmployee).toBe(651 * 4)
  })

  it('依薪資月份選用當時生效的費率版本', () => {
    const versions: RateVersion[] = [
      { effective_from: '2026-01-01', data: R2026, note: null },
      { effective_from: '2027-01-01', data: R2027, note: null },
    ]
    expect(ratesFor(versions, '2026-12')?.minHourlyWage).toBe(196)
    expect(ratesFor(versions, '2027-01')?.minHourlyWage).toBe(205)
    expect(ratesFor(versions, '2025-12')).toBeNull()
  })
})

describe('加班', () => {
  it('平日逐日分段：前 2 小時 1.34，之後 1.67；不是整月合計 1.34', () => {
    const slip = computeSlip(monthly, input({ days: [{ day: 3, kind: 'weekday', hours: 3, lateMin: 0 }] }), R2026, '2026-11')
    expect(amountOf(slip.earnings, '平日加班')).toBe(Math.round(175 * (2 * 1.34 + 1.67)))
  })

  it('休息日 8 小時 = 2×1.34 + 6×1.67', () => {
    const slip = computeSlip(monthly, input({ days: [{ day: 7, kind: 'restday', hours: 8, lateMin: 0 }] }), R2026, '2026-11')
    expect(amountOf(slip.earnings, '休息日加班')).toBe(Math.round(175 * (2 * 1.34 + 6 * 1.67)))
  })

  it.each([
    ['base', 1200], ['base_full', 1250], ['all', 1400],
  ] as const)('國定/投票出勤一日的基數（%s）', (holidayDayBase, expected) => {
    const p = profile({ ...monthly.data, holidayDayBase })
    const slip = computeSlip(p, input({ days: [{ day: 28, kind: 'holiday', hours: 8, lateMin: 0, label: '投票日出勤' }] }), R2026, '2026-11')
    expect(amountOf(slip.earnings, '投票日出勤')).toBe(expected)
  })
})

describe('請假與遲到', () => {
  it('病假扣半薪（本薪+計入基數加給），全勤按天數比例扣', () => {
    const slip = computeSlip(monthly, input({ sickDays: 0.5 }), R2026, '2026-11')
    expect(amountOf(slip.deductions, '病假扣半薪')).toBe(338) // 40500/30×0.5÷2
    expect(amountOf(slip.deductions, '扣比例全勤')).toBe(25)
  })

  it('有事假：扣本薪日薪，且當月不發全勤', () => {
    const slip = computeSlip(monthly, input({ personalDays: 1 }), R2026, '2026-11')
    expect(amountOf(slip.deductions, '事假')).toBe(1200)
    expect(amountOf(slip.earnings, '全勤獎金')).toBeUndefined()
  })

  it('生理假半薪但不動全勤', () => {
    const slip = computeSlip(monthly, input({ menstrualDays: 1 }), R2026, '2026-11')
    expect(amountOf(slip.deductions, '生理假半薪')).toBe(675)
    expect(amountOf(slip.deductions, '扣比例全勤')).toBeUndefined()
  })

  it('遲到以本薪時薪按分鐘計', () => {
    const slip = computeSlip(monthly, input({ days: [{ day: 2, kind: 'weekday', hours: 0, lateMin: 10 }] }), R2026, '2026-11')
    expect(amountOf(slip.deductions, '遲到扣款')).toBe(25) // 36000/240/60×10
  })
})

describe('到職離職與時薪制', () => {
  it('整月算 30 天，月中到職/離職按實際日數', () => {
    expect(employedDays('2026-02', '', '')).toBe(30)
    expect(employedDays('2026-12', '2026-12-16', '')).toBe(16)
    expect(employedDays('2026-11', '', '2026-11-10')).toBe(10)
    expect(employedDays('2026-11', '2026-12-01', '')).toBe(0)
  })

  it('本月不扣勞保／健保：員工不扣、公司負擔也不算；沒勾的那一項照常，勞退不受影響', () => {
    const p = profile({ ...monthly.data, laborGrade: 45800, healthGrade: 45800, pensionGrade: 45800 })
    const normal = computeSlip(p, input({}), R2026, '2026-11')
    const noHealth = computeSlip(p, input({ skipHealth: true }), R2026, '2026-11')
    const neither = computeSlip(p, input({ skipLabor: true, skipHealth: true }), R2026, '2026-11')

    expect(amountOf(normal.deductions, '11月健保')).toBeGreaterThan(0)
    expect(amountOf(noHealth.deductions, '11月健保')).toBeUndefined()
    expect(noHealth.employer.health).toBe(0)
    expect(noHealth.employer.labor).toBe(normal.employer.labor) // 勞保照常
    expect(amountOf(noHealth.deductions, '11月勞保')).toBe(amountOf(normal.deductions, '11月勞保'))

    expect(neither.deductions.some((l) => /勞保|健保/.test(l.label))).toBe(false)
    expect([neither.employer.labor, neither.employer.health]).toEqual([0, 0])
    expect(neither.employer.pension).toBe(normal.employer.pension)
    // 少扣的錢就是實領多的錢
    expect(neither.net - normal.net).toBe((normal.totalDeductions - neither.totalDeductions))
    expect(neither.net).toBeGreaterThan(normal.net)
  })

  it('月中離職：固定薪資按比例、勞保按日、健保不收', () => {
    const p = profile({ ...monthly.data, leaveDate: '2026-11-15', laborGrade: 45800, healthGrade: 45800 })
    const slip = computeSlip(p, input({}), R2026, '2026-11')
    expect(amountOf(slip.earnings, '本薪')).toBe(18000)
    expect(amountOf(slip.deductions, '11月勞保')).toBe(573)
    expect(amountOf(slip.deductions, '11月健保')).toBeUndefined()
  })

  it('時薪低於最低工資要警示（2027 起 205）', () => {
    const p = profile({ payType: 'hourly', weekdayRate: 200, holidayRate: 210 })
    const slip = computeSlip(p, input({ weekdayHours: 80, holidayHours: 30 }), R2027, '2027-01')
    expect(slip.gross).toBe(22300)
    expect(slip.warnings).toContain('時薪 200 低於最低工資 205')
  })

  it('實領一定等於畫面上各項相加相減', () => {
    const p = profile({ ...monthly.data, laborGrade: 45800, healthGrade: 45800, transferFee: 15 })
    const slip = computeSlip(p, input({ sickDays: 1, otLumpHours: 7, adjustments: [{ label: '節日獎金', amount: 1000 }, { label: '補收', amount: -123 }] }), R2026, '2026-11')
    const sum = (l: { amount: number }[]) => l.reduce((a, x) => a + x.amount, 0)
    expect(slip.net).toBe(sum(slip.earnings) - sum(slip.deductions))
    expect([...slip.earnings, ...slip.deductions].every((l) => Number.isInteger(l.amount))).toBe(true)
  })
})

describe('年度假別累計', () => {
  const history = [
    { month: '2026-10', input: { sickDays: 9 } },
    { month: '2026-11', input: { annualDays: 1 } },
    { month: '2026-12', input: { annualDays: 2, sickDays: 0.5 } },
    { month: '2027-01', input: { personalDays: 1 } },
  ]
  const data = { ...emptyProfileData(), leaveCarry: { through: '2026-11', annual: 5, personal: 1, sick: 0 } }

  it('啟用前的累計不重複加計，之後逐月累加', () => {
    expect(leaveYearToDate(data, history, '2026-12')).toMatchObject({ annual: 7, personal: 1, sick: 0.5 })
  })

  it('跨年歸零（曆年制）', () => {
    expect(leaveYearToDate(data, history, '2027-01')).toMatchObject({ annual: 0, personal: 1, sick: 0 })
  })

  it('基本三項以外只累計有請的，啟用前累計涵蓋的月份也要加', () => {
    const rows = [
      { month: '2026-05', input: { paidLeaves: { marriage_leave: 2 }, menstrualDays: 1 } },
      { month: '2026-11', input: { paidLeaves: { marriage_leave: 3 } } },
    ]
    const year = leaveYearToDate(data, rows, '2026-11')
    expect(year.others).toEqual({ marriage_leave: 5, menstrual_leave: 1 })
    expect(leaveYearToDate(data, rows, '2027-01').others).toEqual({})
  })
})

describe('請假帶入', () => {
  it('已核准假單覆蓋排班標記（半天），公休日不算，待審的只計數', () => {
    const totals = leaveDaysInMonth(
      [
        { leave_type: 'sick_leave', start_date: '2026-11-05', end_date: '2026-11-05', day_part: 'am', status: 'approved' },
        { leave_type: 'personal_leave', start_date: '2026-11-10', end_date: '2026-11-11', day_part: 'full', status: 'manager_approved' },
        { leave_type: 'personal_leave', start_date: '2026-11-20', end_date: '2026-11-20', day_part: 'full', status: 'pending' },
        { leave_type: 'sick_leave', start_date: '2026-11-25', end_date: '2026-11-25', day_part: 'full', status: 'rejected' },
      ],
      [
        { date: '2026-11-05', attendance_type: 'sick_leave' },
        { date: '2026-11-11', attendance_type: 'company_off' },
        { date: '2026-11-18', attendance_type: 'annual_leave' },
        { date: '2026-10-31', attendance_type: 'sick_leave' },
      ],
      '2026-11',
    )
    expect(totals).toMatchObject({ sickDays: 0.5, personalDays: 1, annualDays: 1, pending: 1 })
  })
})

describe('投保級距分級表（每年一套）', () => {
  const seeded = (date: string) => JSON.parse(sql.match(new RegExp(`\\('${date}', '(\\{.*?\\})'`))![1]) as Rates

  // 級數與最低級距依官方公告：勞保局分級表、衛福部健保分級表（116 年為預告草案）
  it.each([
    ['2026-01-01', 28, 58, 62],
    ['2027-01-01', 28, 57, 62],
  ])('%s 級數正確、健保最低級距等於最低工資', (date, labor, health, pension) => {
    const r = seeded(date)
    expect([r.laborGrades!.length, r.healthGrades!.length, r.pensionGrades!.length]).toEqual([labor, health, pension])
    expect(r.healthGrades![0]).toBe(r.minMonthlyWage)
    expect(r.laborGrades).toContain(r.minMonthlyWage)
    expect(r.pensionGrades).toContain(r.minMonthlyWage)
    for (const list of [r.laborGrades!, r.healthGrades!, r.pensionGrades!]) expect(list).toEqual([...list].sort((a, b) => a - b))
  })

  it('換年度後舊級距要提醒重選', () => {
    const p = profile({ baseSalary: 36000, laborGrade: 29500, healthGrade: 29500, pensionGrade: 30300 })
    const warningsOf = (date: string, month: string) => computeSlip(p, input({}), seeded(date), month).warnings.filter((w) => w.includes('級距'))
    expect(warningsOf('2026-01-01', '2026-11')).toEqual([])
    expect(warningsOf('2027-01-01', '2027-01')).toEqual([
      '健保級距 29,500 不在本月適用的分級表',
      '勞退級距 30,300 不在本月適用的分級表',
      '勞保級距 29,500 低於最低工資 30,900',
    ])
  })

  it('貼上的級距文字：千分位與分隔逗號都能讀', () => {
    expect(parseGrades('31,800, 30900,31800\n45,800、11100')).toEqual([11100, 30900, 31800, 45800])
  })
})

describe('假別給薪', () => {
  const base = profile({ baseSalary: 36000, fullAttendance: 1500, hireDate: '2024-01-01', laborGrade: 38200, healthGrade: 38200, pensionGrade: 38200, transferFee: 15 })
  const clean = computeSlip(base, input({}), R2026, '2026-11')

  it('婚、喪、公、公傷、產檢、陪產、補休、國定假日：月薪照發、全勤不扣', () => {
    const s = computeSlip(base, input({ paidLeaves: { marriage_leave: 14, bereavement_leave: 3, official_leave: 1, injury_leave: 2, prenatal_leave: 1, paternity_leave: 7, comp_leave: 1, public_holiday: 1 } }), R2026, '2026-11')
    expect(s.net).toBe(clean.net)
    expect(amountOf(s.earnings, '全勤獎金')).toBe(1500)
  })

  it('產假年資滿 6 個月全薪', () => {
    expect(computeSlip(base, input({ paidLeaves: { maternity_leave: 30 } }), R2026, '2026-11').net).toBe(clean.net)
  })

  it('產假年資未滿 6 個月扣半薪，整月以 30 日計，全勤不扣', () => {
    const fresh = profile({ ...base.data, hireDate: '2026-09-01' })
    const s = computeSlip(fresh, input({ paidLeaves: { maternity_leave: 31 }, maternityStart: '2026-12-01' }), R2026, '2026-12')
    expect(amountOf(s.deductions, '產假半薪')).toBe(18000)
    expect(amountOf(s.earnings, '全勤獎金')).toBe(1500)
  })

  it('年資以產假開始日判斷，剛滿 6 個月算全薪', () => {
    const p = profile({ ...base.data, hireDate: '2026-05-15' })
    const half = (maternityStart: string) => amountOf(computeSlip(p, input({ paidLeaves: { maternity_leave: 10 }, maternityStart }), R2026, '2026-11').deductions, '產假半薪')
    expect(half('2026-11-15')).toBeUndefined()
    expect(half('2026-11-14')).toBe(6000)
  })

  it('其他假不自動扣薪，只提醒', () => {
    const s = computeSlip(base, input({ paidLeaves: { other_leave: 2 } }), R2026, '2026-11')
    expect(s.net).toBe(clean.net)
    expect(s.warnings.join()).toContain('其他假 2 天')
  })

  const part = profile({ payType: 'hourly', weekdayRate: 200, holidayRate: 200, hireDate: '2024-01-01' })

  it('時薪：全薪假與半薪假預設每天 8 小時並提醒', () => {
    const s = computeSlip(part, input({ weekdayHours: 40, sickDays: 1, menstrualDays: 1, paidLeaves: { marriage_leave: 2 } }), R2026, '2026-11')
    expect(amountOf(s.earnings, '有薪假')).toBe(200 * 16)
    expect(amountOf(s.earnings, '半薪假')).toBe(200 * 16 / 2)
    expect(s.warnings.join()).toContain('8 小時')
  })

  it('時薪：改填實際時數後照填的算', () => {
    const s = computeSlip(part, input({ sickDays: 1, paidLeaves: { bereavement_leave: 3 }, paidLeaveHours: 12, halfLeaveHours: 4 }), R2026, '2026-11')
    expect(amountOf(s.earnings, '有薪假')).toBe(2400)
    expect(amountOf(s.earnings, '半薪假')).toBe(400)
    expect(s.warnings.join()).not.toContain('8 小時')
  })
})

describe('單位合計', () => {
  it('已結束的南雅店獨立統計，不併入興南店', () => {
    const slip = (net: number) => ({ gross: net, net, employer: { total: 0 } }) as Parameters<typeof unitTotals>[0][number]['slip']
    const t = unitTotals([{ unit: 'nanya', slip: slip(100) }, { unit: 'xingnan', slip: slip(30) }, { unit: 'nanya', slip: slip(50) }])
    expect([t.nanya.people, t.nanya.net, t.xingnan.people, t.xingnan.net]).toEqual([2, 150, 1, 30])
  })
})

describe('育嬰留停', () => {
  const data = { baseSalary: 36000, fullAttendance: 1500, hireDate: '2024-01-01', laborGrade: 38200, healthGrade: 38200, pensionGrade: 38200, transferFee: 15 }
  const slipFor = (parentalStart: string, parentalEnd: string, month: string) =>
    computeSlip(profile({ ...data, parentalStart, parentalEnd }), input({}), R2026, month)

  it('整月留停：不發薪、不扣保費、公司不負擔', () => {
    const s = slipFor('2026-10-01', '', '2026-11')
    expect([s.gross, s.net, s.employer.total, s.onParentalLeave]).toEqual([0, 0, 0, true])
  })

  it('整月留停但那個月還填了請假天數：不倒扣、不變負數', () => {
    const p = profile({ ...data, hireDate: '2026-09-01', parentalStart: '2026-10-01' })
    const s = computeSlip(p, input({ sickDays: 2, paidLeaves: { maternity_leave: 30 } }), R2026, '2026-11')
    expect([s.gross, s.net]).toEqual([0, 0])
    const part = profile({ ...p.data, payType: 'hourly', weekdayRate: 200, holidayRate: 200, fullAttendance: 1500 })
    const h = computeSlip(part, input({ sickDays: 2, paidLeaves: { marriage_leave: 3 } }), R2026, '2026-11')
    expect([h.gross, h.net]).toEqual([0, 0])
  })

  it('月中開始留停：按日數給薪，月底在留停中不收健保', () => {
    const s = slipFor('2026-11-16', '2027-05-15', '2026-11')
    expect(amountOf(s.earnings, '本薪')).toBe(18000)
    expect(amountOf(s.deductions, '11月健保')).toBeUndefined()
    expect(amountOf(s.deductions, '11月勞保')).toBe(478)
  })

  it('月中復職：按日數給薪，月底在職收整月健保', () => {
    const s = slipFor('2026-05-01', '2026-11-15', '2026-11')
    expect(amountOf(s.earnings, '本薪')).toBe(18000)
    expect(amountOf(s.deductions, '11月健保')).toBe(592)
  })

  it('留停期間以外的月份不受影響', () => {
    expect(slipFor('2027-01-01', '', '2026-11').net).toBe(computeSlip(profile(data), input({}), R2026, '2026-11').net)
  })
})

describe('系統假單帶入', () => {
  const req = (leave_type: string, start_date: string, end_date: string) => ({ leave_type, start_date, end_date, day_part: 'full', status: 'approved' })

  it('婚喪等假分類彙總；產假含休息日、並記下開始日', () => {
    const marks = [{ date: '2026-11-07', attendance_type: 'rest_day' }]
    const wedding = leaveDaysInMonth([req('marriage_leave', '2026-11-06', '2026-11-08')], marks, '2026-11')
    expect(wedding.paidLeaves).toEqual({ marriage_leave: 2 })
    const birth = leaveDaysInMonth([req('maternity_leave', '2026-10-28', '2026-11-10')], marks, '2026-11')
    expect([birth.paidLeaves.maternity_leave, birth.maternityStart]).toEqual([10, '2026-10-28'])
  })
})

describe('假別剩餘天數', () => {
  const bal = (leave_type: string, total_days: number, used_days: number) => ({ leave_type, total_days, used_days })
  const balances = [bal('personal_leave', 14, 9), bal('family_care_leave', 7, 3), bal('marriage_leave', 14, 8)]

  it('家庭照顧假併入事假計算', () => {
    expect(remainingDays(balances, 'personal_leave')).toBe(2)
    expect(remainingDays(balances, 'family_care_leave')).toBe(2)
  })

  it('婚假 14 天；沒有年度額度的假別不顯示剩餘', () => {
    expect(remainingDays(balances, 'marriage_leave')).toBe(6)
    expect(remainingDays(balances, 'bereavement_leave')).toBeNull()
  })
})

describe('月份平移：換月份的箭頭不能在跨年時出錯', () => {
  it('跨年往前、往後', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2025-12', 1)).toBe('2026-01')
  })
  it('一般月份補零、可一次移多個月', () => {
    expect(shiftMonth('2026-10', -1)).toBe('2026-09')
    expect(shiftMonth('2026-11', 14)).toBe('2028-01')
    expect(shiftMonth('2026-03', -15)).toBe('2024-12')
  })
})
