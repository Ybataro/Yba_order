/**
 * 薪資計算（純函式，無 IO）
 *
 * 算法照 2026 年 Excel 薪資條的現行做法：
 *   加班基數   = 本薪 + 全勤 + 「計入基數」的加給，÷30÷8
 *   病假扣半薪 = (本薪 + 計入基數的加給) ÷30 × 天 ÷2，全勤按天數比例扣
 *   事假       = 本薪 ÷30 × 天，當月不發全勤
 *   遲到       = 本薪 ÷30÷8÷60 × 分鐘
 * 與 Excel 不同處（依法規）：平日加班逐日分段，前 2 小時 1.34、之後 1.67。
 * 每一項四捨五入到元，實領 = 各項相加。
 */

// nanya：2024/11 結束營業的南雅店，只有歷史薪資；與 2025/3 才開的興南店無關
export type Unit = 'kitchen' | 'lehua' | 'xingnan' | 'nanya'
export const UNITS: Unit[] = ['kitchen', 'lehua', 'xingnan', 'nanya']
export const UNIT_LABEL: Record<Unit, string> = { kitchen: '央廚', lehua: '樂華店', xingnan: '興南店', nanya: '南雅店' }

export type PayType = 'monthly' | 'hourly'
/** 國定/投票/颱風出勤的日薪基數：本薪 / 本薪+全勤 / 本薪+全勤+加給 */
export type HolidayDayBase = 'base' | 'base_full' | 'all'

export interface Allowance {
  name: string
  amount: number
  inBase: boolean
}

export interface ProfileData {
  title: string
  payType: PayType
  baseSalary: number
  weekdayRate: number
  holidayRate: number
  fullAttendance: number
  allowances: Allowance[]
  holidayDayBase: HolidayDayBase
  /** 投保級距；0 = 公司不投保 */
  laborGrade: number
  healthGrade: number
  pensionGrade: number
  dependents: number
  pensionSelfPct: number
  transferFee: number
  bankAccount: string
  hireDate: string
  leaveDate: string
  annualLeaveDays: number
  /** 育嬰留停起訖（含當日）；迄日空白 = 尚未復職 */
  parentalStart?: string
  parentalEnd?: string
  /** 系統啟用前的當年度累計（截至 through 那個月） */
  leaveCarry?: LeaveCount & { through: string }
}

export interface LeaveCount {
  annual: number
  personal: number
  sick: number
}

export interface PayProfile {
  id: string
  staffId: string | null
  fullName: string
  unit: Unit
  sortOrder: number
  data: ProfileData
}

export interface Rates {
  laborOrdinaryPct: number
  laborEmploymentPct: number
  laborEmployeeShare: number
  laborEmployerShare: number
  healthPct: number
  healthEmployeeShare: number
  healthEmployerShare: number
  healthAvgDependents: number
  pensionEmployerPct: number
  minMonthlyWage: number
  minHourlyWage: number
  /** 投保級距分級表，每年一套，跟著費率版本走 */
  laborGrades?: number[]
  healthGrades?: number[]
  pensionGrades?: number[]
}

export type GradeListKey = 'laborGrades' | 'healthGrades' | 'pensionGrades'
export type NumericRateKey = Exclude<keyof Rates, GradeListKey>

/** 民國年，例如 '2027-01-01' → 116 */
export const rocYear = (date: string) => Number(date.slice(0, 4)) - 1911

/** 從貼上的文字取出級距金額；逗號可當千分位，也可當分隔 */
export function parseGrades(text: string): number[] {
  const found = (text.match(/\d{1,3}(?:,\d{3})+(?!\d)|\d+/g) ?? []).map((t) => Number(t.replaceAll(',', '')))
  return [...new Set(found)].filter((n) => n > 0).sort((a, b) => a - b)
}

export interface RateVersion {
  effective_from: string
  data: Rates
  note: string | null
}

export type DayKind = 'weekday' | 'restday' | 'holiday'
export const DAY_KIND_LABEL: Record<DayKind, string> = { weekday: '平日', restday: '休息日', holiday: '國定' }

export interface DayRecord {
  /** 幾號；0 = 未指定日期 */
  day: number
  kind: DayKind
  hours: number
  lateMin: number
  label?: string
}

export interface Adjustment {
  label: string
  /** 正數 = 應付，負數 = 應扣 */
  amount: number
}

export interface MonthInput {
  days: DayRecord[]
  weekdayHours: number
  holidayHours: number
  /** 平日加班合計（全部 ×1.34），沿用舊紀錄時使用 */
  otLumpHours: number
  personalDays: number
  sickDays: number
  menstrualDays: number
  familyDays: number
  annualDays: number
  /** 其餘假別（假別 id → 天數），除產假年資未滿 6 個月外一律全薪 */
  paidLeaves: Record<string, number>
  /** 產假開始日，判斷年資用 */
  maternityStart?: string
  /** 時薪人員請假應給薪的時數；未填以每天 8 小時估算 */
  paidLeaveHours?: number
  halfLeaveHours?: number
  /** 本月不扣勞保／健保（含公司負擔）：部分工時、當月加退保、由別處投保等 */
  skipLabor?: boolean
  skipHealth?: boolean
  adjustments: Adjustment[]
  note: string
}

export const emptyInput = (): MonthInput => ({
  days: [], weekdayHours: 0, holidayHours: 0, otLumpHours: 0,
  personalDays: 0, sickDays: 0, menstrualDays: 0, familyDays: 0, annualDays: 0,
  paidLeaves: {}, adjustments: [], note: '',
})

export const emptyProfileData = (): ProfileData => ({
  title: '', payType: 'monthly', baseSalary: 0, weekdayRate: 0, holidayRate: 0,
  fullAttendance: 0, allowances: [], holidayDayBase: 'all',
  laborGrade: 0, healthGrade: 0, pensionGrade: 0, dependents: 0, pensionSelfPct: 0,
  transferFee: 0, bankAccount: '', hireDate: '', leaveDate: '', annualLeaveDays: 0,
})

export interface SlipLine {
  label: string
  amount: number
  detail?: string
}

export interface Slip {
  earnings: SlipLine[]
  deductions: SlipLine[]
  gross: number
  totalDeductions: number
  net: number
  /** 投保薪資（列印用；隨薪資單一起鎖定） */
  insured: number
  employer: { labor: number; health: number; pension: number; total: number }
  warnings: string[]
  /** 整個月都在育嬰留停 */
  onParentalLeave?: boolean
  /** 從 Excel 薪資總表匯入的歷史薪資單：只供查看與列印，不能解鎖重算 */
  imported?: boolean
}

export const money = (n: number) => n.toLocaleString('zh-TW')

const round = (x: number) => Math.round(x + 1e-7)
const num = (x: number) => (Number.isFinite(x) ? x : 0)
const trim = (x: number) => Number(x.toFixed(2)).toString()

/** 依分段倍率加權時數。tiers = [該段長度, 倍率] */
function weighted(hours: number, tiers: [number, number][]): number {
  let left = hours
  let total = 0
  for (const [length, multiplier] of tiers) {
    const part = Math.min(left, length)
    if (part <= 0) break
    total += part * multiplier
    left -= part
  }
  return total
}

const WEEKDAY_TIERS: [number, number][] = [[2, 1.34], [Infinity, 1.67]]
const RESTDAY_TIERS: [number, number][] = [[2, 1.34], [6, 1.67], [Infinity, 2.67]]

/** 往前/往後平移幾個月：('2026-01', -1) → '2025-12' */
export function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split('-').map(Number)
  const index = year * 12 + (mon - 1) + delta
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

export function monthBounds(month: string): { start: string; end: string; lastDay: number } {
  const [y, m] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { start: `${month}-01`, end: `${month}-${String(lastDay).padStart(2, '0')}`, lastDay }
}

const inParental = (date: string, start: string, end: string) => !!start && date >= start && (!end || date <= end)

/** 當月計薪日數（30 日制）：整月 30，月中到職/離職/育嬰留停按實際日數 */
export function employedDays(month: string, hireDate: string, leaveDate: string, parentalStart = '', parentalEnd = ''): number {
  const { start, end, lastDay } = monthBounds(month)
  if (hireDate && hireDate > end) return 0
  if (leaveDate && leaveDate < start) return 0
  const first = hireDate && hireDate > start ? Number(hireDate.slice(8, 10)) : 1
  const last = leaveDate && leaveDate < end ? Number(leaveDate.slice(8, 10)) : lastDay
  if (last < first) return 0
  let worked = 0
  for (let day = first; day <= last; day++) {
    if (!inParental(`${month}-${String(day).padStart(2, '0')}`, parentalStart, parentalEnd)) worked++
  }
  return worked === lastDay ? 30 : Math.min(worked, 30)
}

export function ratesFor(versions: RateVersion[], month: string): Rates | null {
  const firstDay = `${month}-01`
  const usable = versions
    .filter((v) => v.effective_from <= firstDay)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))
  return usable[0]?.data ?? null
}

/** 勞保自付或公司負擔（普通事故與就業保險分開四捨五入，與勞保局分級表一致） */
function laborPremium(grade: number, share: number, rates: Rates): number {
  return round((grade * rates.laborOrdinaryPct * share) / 100) + round((grade * rates.laborEmploymentPct * share) / 100)
}

export function premiums(data: Pick<ProfileData, 'laborGrade' | 'healthGrade' | 'pensionGrade' | 'dependents' | 'pensionSelfPct'>, rates: Rates) {
  const healthPerPerson = round((data.healthGrade * rates.healthPct * rates.healthEmployeeShare) / 100)
  return {
    laborEmployee: laborPremium(data.laborGrade, rates.laborEmployeeShare, rates),
    laborEmployer: laborPremium(data.laborGrade, rates.laborEmployerShare, rates),
    healthEmployee: healthPerPerson * (1 + Math.min(Math.max(data.dependents, 0), 3)),
    healthEmployer: round((data.healthGrade * rates.healthPct * rates.healthEmployerShare * rates.healthAvgDependents) / 100),
    pensionEmployer: round((data.pensionGrade * rates.pensionEmployerPct) / 100),
    pensionSelf: round((data.pensionGrade * data.pensionSelfPct) / 100),
  }
}

/** 不在固定欄位裡的假別 */
export const PAID_LEAVE_TYPES = [
  'marriage_leave', 'bereavement_leave', 'official_leave', 'injury_leave', 'maternity_leave',
  'prenatal_leave', 'paternity_leave', 'comp_leave', 'public_holiday', 'other_leave',
] as const

function sixMonthsAfter(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y, m + 6, 0)).getUTCDate()
  return new Date(Date.UTC(y, m + 5, Math.min(d, lastDay))).toISOString().slice(0, 10)
}

/** 本月請假中「全薪」與「半薪」的天數（時薪人員換算時數用） */
export function leavePayDays(hireDate: string, input: MonthInput, month: string) {
  const paid = input.paidLeaves ?? {}
  const maternity = paid.maternity_leave ?? 0
  const maternityHalf = maternity > 0 && !!hireDate && sixMonthsAfter(hireDate) > (input.maternityStart || `${month}-01`)
  // 「其他」假別規則不明，不自動給薪
  const others = PAID_LEAVE_TYPES.filter((t) => t !== 'maternity_leave' && t !== 'other_leave').reduce((sum, t) => sum + (paid[t] ?? 0), 0)
  return {
    maternity,
    maternityHalf,
    full: others + (maternityHalf ? 0 : maternity),
    half: input.sickDays + input.menstrualDays + (maternityHalf ? maternity : 0),
  }
}

export function computeSlip(profile: PayProfile, input: MonthInput, rates: Rates, month: string): Slip {
  const p = profile.data
  const monthNo = Number(month.slice(5, 7))
  const days = employedDays(month, p.hireDate, p.leaveDate, p.parentalStart, p.parentalEnd)
  const onParentalLeave = days === 0 && employedDays(month, p.hireDate, p.leaveDate) > 0
  const leavePay = leavePayDays(p.hireDate, input, month)
  const ratio = days / 30
  const monthly = p.payType === 'monthly'
  const warnings: string[] = []
  const earnings: SlipLine[] = []
  const deductions: SlipLine[] = []
  const earn = (label: string, amount: number, detail?: string) => {
    if (round(amount) !== 0) earnings.push({ label, amount: round(amount), detail })
  }
  const deduct = (label: string, amount: number, detail?: string) => {
    if (round(amount) !== 0) deductions.push({ label, amount: round(amount), detail })
  }

  const inBase = p.allowances.filter((a) => a.inBase).reduce((sum, a) => sum + a.amount, 0)
  const overtimeBase = p.baseSalary + p.fullAttendance + inBase
  const sickBase = p.baseSalary + inBase
  const holidayBase = p.holidayDayBase === 'base' ? p.baseSalary
    : p.holidayDayBase === 'base_full' ? p.baseSalary + p.fullAttendance
      : overtimeBase
  const prorated = days < 30 ? `在職 ${days} 天` : undefined

  // ── 固定項目 ──
  if (monthly) {
    earn('本薪', p.baseSalary * ratio, prorated)
    if (p.fullAttendance > 0 && input.personalDays === 0) earn('全勤獎金', p.fullAttendance * ratio, prorated)
  } else {
    earn('平日薪資', p.weekdayRate * input.weekdayHours, `${trim(input.weekdayHours)} 時 × ${p.weekdayRate}`)
    earn('假日薪資', p.holidayRate * input.holidayHours, `${trim(input.holidayHours)} 時 × ${p.holidayRate}`)
    if (input.personalDays === 0 && days > 0) earn('全勤獎金', p.fullAttendance)
    earn('特休', p.weekdayRate * 8 * input.annualDays, `${trim(input.annualDays)} 天`)
    const fullHours = days > 0 && leavePay.full > 0 ? input.paidLeaveHours ?? leavePay.full * 8 : 0
    const halfHours = days > 0 && leavePay.half > 0 ? input.halfLeaveHours ?? leavePay.half * 8 : 0
    earn('有薪假', p.weekdayRate * fullHours, `${trim(fullHours)} 時`)
    earn('半薪假', p.weekdayRate * halfHours / 2, `${trim(halfHours)} 時 × 半薪`)
    if (days > 0 && ((leavePay.full > 0 && input.paidLeaveHours === undefined) || (leavePay.half > 0 && input.halfLeaveHours === undefined))) {
      warnings.push(leavePay.maternity > 0 ? '產假天數含休息日，請改填實際應上班時數' : '請假時數先以每天 8 小時估算，請依排班修改')
    }
  }
  for (const a of p.allowances) earn(a.name, monthly ? a.amount * ratio : days > 0 ? a.amount : 0)

  // ── 加班 ──
  const overtimeHourly = monthly ? overtimeBase / 30 / 8 : p.weekdayRate
  let weekdayPay = 0, weekdayHours = 0, restPay = 0, restHours = 0
  const holidayPay = new Map<string, { pay: number; hours: number }>()
  for (const d of input.days) {
    const hours = num(d.hours)
    if (hours <= 0) continue
    if (d.kind === 'weekday') {
      weekdayPay += overtimeHourly * weighted(hours, WEEKDAY_TIERS)
      weekdayHours += hours
      if (hours > 4) warnings.push(`${d.day || '?'} 號平日加班 ${trim(hours)} 小時，超過法定上限 4 小時`)
    } else if (d.kind === 'restday') {
      restPay += (monthly ? overtimeHourly : p.holidayRate) * weighted(hours, RESTDAY_TIERS)
      restHours += hours
    } else {
      const firstEight = Math.min(hours, 8) * (monthly ? holidayBase / 30 / 8 : p.holidayRate)
      const beyond = (monthly ? overtimeHourly : p.holidayRate) * weighted(Math.max(hours - 8, 0), WEEKDAY_TIERS)
      const label = d.label || '國定假日出勤'
      const acc = holidayPay.get(label) ?? { pay: 0, hours: 0 }
      holidayPay.set(label, { pay: acc.pay + firstEight + beyond, hours: acc.hours + hours })
    }
  }
  if (input.otLumpHours > 0) {
    weekdayPay += overtimeHourly * 1.34 * input.otLumpHours
    weekdayHours += input.otLumpHours
  }
  earn('平日加班', weekdayPay, `${trim(weekdayHours)} 時`)
  earn('休息日加班', restPay, `${trim(restHours)} 時`)
  for (const [label, v] of holidayPay) earn(label, v.pay, `${trim(v.hours)} 時`)

  // ── 請假與遲到 ──（整月不在職或育嬰留停就沒有薪水可扣）
  if (monthly && days > 0) {
    deduct('事假', (p.baseSalary / 30) * input.personalDays, `${trim(input.personalDays)} 天`)
    deduct('家庭照顧假', (p.baseSalary / 30) * input.familyDays, `${trim(input.familyDays)} 天`)
    deduct('病假扣半薪', (sickBase / 30) * input.sickDays / 2, `${trim(input.sickDays)} 天`)
    deduct('生理假半薪', (sickBase / 30) * input.menstrualDays / 2, `${trim(input.menstrualDays)} 天`)
    if (leavePay.maternityHalf) {
      // 整月產假以 30 日計
      const counted = leavePay.maternity >= monthBounds(month).lastDay ? 30 : Math.min(leavePay.maternity, 30)
      deduct('產假半薪', (sickBase / 30) * counted / 2, `${trim(leavePay.maternity)} 天，年資未滿 6 個月`)
    }
    if (p.fullAttendance > 0 && input.personalDays === 0 && input.sickDays > 0) {
      deduct('扣比例全勤', Math.min((p.fullAttendance / 30) * input.sickDays, p.fullAttendance), `病假 ${trim(input.sickDays)} 天`)
    }
  } else if (!monthly && days > 0 && input.personalDays === 0 && input.sickDays > 0 && p.fullAttendance > 0) {
    deduct('扣比例全勤', Math.min((p.fullAttendance / 30) * input.sickDays, p.fullAttendance), `病假 ${trim(input.sickDays)} 天`)
  }
  const lateMinutes = input.days.reduce((sum, d) => sum + num(d.lateMin), 0)
  const lateHourly = monthly ? p.baseSalary / 30 / 8 : p.weekdayRate
  deduct('遲到扣款', (lateHourly / 60) * lateMinutes, `${trim(lateMinutes)} 分`)

  // ── 一次性加扣 ──
  for (const a of input.adjustments) {
    if (a.amount > 0) earn(a.label || '其他', a.amount)
    else deduct(a.label || '其他扣款', -a.amount)
  }

  // ── 勞健保、勞退 ──
  const fee = premiums(p, rates)
  // 健保以月底在保為準；勞保、勞退按在職日數
  const { end } = monthBounds(month)
  // 育嬰留停期間公司免繳保費，自付部分由員工向勞保局遞延繳納，不從薪資扣
  const onMonthEnd = days > 0 && (!p.leaveDate || p.leaveDate >= end) && !inParental(end, p.parentalStart ?? '', p.parentalEnd ?? '')
  const laborOn = !input.skipLabor
  const healthOn = onMonthEnd && !input.skipHealth
  const laborEmployee = laborOn ? round(fee.laborEmployee * ratio) : 0
  const healthEmployee = healthOn ? fee.healthEmployee : 0
  const pensionSelf = round(fee.pensionSelf * ratio)
  deduct(`${monthNo}月勞保`, laborEmployee)
  deduct(`${monthNo}月健保${p.dependents > 0 ? `(眷${p.dependents})` : ''}`, healthEmployee)
  deduct(`勞退自提${trim(p.pensionSelfPct)}%`, pensionSelf)
  if (days > 0) deduct('轉帳手續費', p.transferFee)

  const employer = {
    labor: laborOn ? round(fee.laborEmployer * ratio) : 0,
    health: healthOn ? fee.healthEmployer : 0,
    pension: round(fee.pensionEmployer * ratio),
    total: 0,
  }
  employer.total = employer.labor + employer.health + employer.pension

  const gross = earnings.reduce((sum, l) => sum + l.amount, 0)
  const totalDeductions = deductions.reduce((sum, l) => sum + l.amount, 0)

  if (monthly && p.baseSalary + p.fullAttendance + inBase < rates.minMonthlyWage) {
    warnings.push(`月薪低於最低工資 ${rates.minMonthlyWage}`)
  }
  if (!monthly) {
    const lowest = Math.min(...[p.weekdayRate, p.holidayRate].filter((r) => r > 0))
    if (lowest < rates.minHourlyWage) warnings.push(`時薪 ${lowest} 低於最低工資 ${rates.minHourlyWage}`)
    if (input.weekdayHours + input.holidayHours === 0 && days > 0) warnings.push('尚未輸入上班時數')
  }
  for (const [label, grade, list] of [
    ['勞保', p.laborGrade, rates.laborGrades],
    ['健保', p.healthGrade, rates.healthGrades],
    ['勞退', p.pensionGrade, rates.pensionGrades],
  ] as const) {
    if (grade > 0 && list?.length && !list.includes(grade)) warnings.push(`${label}級距 ${money(grade)} 不在本月適用的分級表`)
  }
  // 勞保分級表另含部分工時的低級距，月薪人員不適用
  if (monthly && p.laborGrade > 0 && p.laborGrade < rates.minMonthlyWage) warnings.push(`勞保級距 ${money(p.laborGrade)} 低於最低工資 ${money(rates.minMonthlyWage)}`)
  if (onParentalLeave) warnings.push('育嬰留停中，本月不發固定薪資')
  else if (days < 30) warnings.push(`本月在職 ${days} 天，固定薪資按比例`)
  const otherDays = input.paidLeaves?.other_leave ?? 0
  if (otherDays > 0) warnings.push(`其他假 ${trim(otherDays)} 天：系統不自動扣薪或給薪，需要請用本月加扣`)
  if (leavePay.maternity > 0 && !p.hireDate) warnings.push('沒有到職日，產假先以全薪計')
  // 時薪還沒輸入時數時，負數是必然的，不重複提醒
  if (gross - totalDeductions < 0 && (monthly || gross > 0)) warnings.push('實領為負數')

  const insured = p.laborGrade || p.healthGrade || p.pensionGrade
  return { earnings, deductions, gross, totalDeductions, net: gross - totalDeductions, insured, employer, warnings, onParentalLeave }
}

// ── 從系統資料帶入 ─────────────────────────────────────────

export interface LeaveRecord {
  leave_type: string
  start_date: string
  end_date: string
  day_part: string | null
  status: string
}

export interface ScheduleMark {
  date: string
  attendance_type: string | null
}

const LEAVE_FIELD: Record<string, 'personalDays' | 'sickDays' | 'menstrualDays' | 'familyDays' | 'annualDays'> = {
  personal_leave: 'personalDays',
  sick_leave: 'sickDays',
  menstrual_leave: 'menstrualDays',
  family_care_leave: 'familyDays',
  annual_leave: 'annualDays',
}

/** 當月請假天數：排班表標記為底，已核准（含主管已簽）的假單覆蓋（可表達半天） */
export function leaveDaysInMonth(requests: LeaveRecord[], schedules: ScheduleMark[], month: string) {
  const { start, end } = monthBounds(month)
  const byDate = new Map<string, { type: string; days: number }>()
  const isLeave = (type: string) => type in LEAVE_FIELD || (PAID_LEAVE_TYPES as readonly string[]).includes(type)
  let maternityStart: string | undefined
  for (const s of schedules) {
    if (s.date >= start && s.date <= end && s.attendance_type && isLeave(s.attendance_type)) {
      byDate.set(s.date, { type: s.attendance_type, days: 1 })
    }
  }
  let pending = 0
  for (const r of requests) {
    if (r.end_date < start || r.start_date > end) continue
    if (r.status === 'pending') pending++
    if (r.status !== 'approved' && r.status !== 'manager_approved') continue
    if (r.leave_type === 'maternity_leave' && (!maternityStart || r.start_date < maternityStart)) maternityStart = r.start_date
    const days = r.day_part === 'am' || r.day_part === 'pm' ? 0.5 : 1
    for (let t = Date.parse(r.start_date); t <= Date.parse(r.end_date); t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10)
      if (date < start || date > end) continue
      // 排班表已標成公休/例假的日子不算請假天數
      const mark = schedules.find((s) => s.date === date)?.attendance_type
      // 產假按日曆天計，不扣除
      if (r.leave_type !== 'maternity_leave' && (mark === 'company_off' || mark === 'regular_leave' || mark === 'rest_day')) continue
      byDate.set(date, { type: r.leave_type, days })
    }
  }
  const totals = { personalDays: 0, sickDays: 0, menstrualDays: 0, familyDays: 0, annualDays: 0 }
  const paidLeaves: Record<string, number> = {}
  for (const { type, days } of byDate.values()) {
    const field = LEAVE_FIELD[type]
    if (field) totals[field] += days
    else if (isLeave(type)) paidLeaves[type] = (paidLeaves[type] ?? 0) + days
  }
  return { ...totals, paidLeaves, maternityStart, pending }
}

/** 特休、事假、病假以外的假別，薪資條年度累計只列有請的 */
export const EXTRA_LEAVE_TYPES = ['menstrual_leave', 'family_care_leave', ...PAID_LEAVE_TYPES] as const

/** 當年度累計請假天數（到 month 為止），history 為本人各月的輸入。others：基本三項以外、有請的假別 */
export function leaveYearToDate(data: ProfileData, history: { month: string; input: Partial<MonthInput> }[], month: string): LeaveCount & { others: Record<string, number> } {
  const year = month.slice(0, 4)
  const carry = data.leaveCarry?.through.startsWith(year) ? data.leaveCarry : undefined
  const total: LeaveCount = { annual: carry?.annual ?? 0, personal: carry?.personal ?? 0, sick: carry?.sick ?? 0 }
  const others: Record<string, number> = {}
  const addOther = (type: string, days = 0) => { if (days > 0) others[type] = (others[type] ?? 0) + days }
  for (const h of history) {
    if (!h.month.startsWith(year) || h.month > month) continue
    // 啟用前的累計只含特休/事假/病假，其他假別仍逐月加總
    addOther('menstrual_leave', h.input.menstrualDays)
    addOther('family_care_leave', h.input.familyDays)
    for (const [type, days] of Object.entries(h.input.paidLeaves ?? {})) addOther(type, days)
    if (carry && h.month <= carry.through) continue
    total.annual += h.input.annualDays ?? 0
    total.personal += h.input.personalDays ?? 0
    total.sick += h.input.sickDays ?? 0
  }
  return { ...total, others }
}

export function dayKindFromSchedule(attendanceType: string | null | undefined): DayKind {
  if (attendanceType === 'rest_day' || attendanceType === 'regular_leave' || attendanceType === 'company_off') return 'restday'
  if (attendanceType === 'national_holiday') return 'holiday'
  return 'weekday'
}

/** 盈餘統計用：各單位人事成本（應付合計）與公司負擔 */
export function unitTotals(rows: { unit: Unit; slip: Slip }[]) {
  const totals: Record<Unit, { people: number; gross: number; net: number; employer: number }> = {
    kitchen: { people: 0, gross: 0, net: 0, employer: 0 },
    lehua: { people: 0, gross: 0, net: 0, employer: 0 },
    xingnan: { people: 0, gross: 0, net: 0, employer: 0 },
    nanya: { people: 0, gross: 0, net: 0, employer: 0 },
  }
  for (const { unit, slip } of rows) {
    totals[unit].people += 1
    totals[unit].gross += slip.gross
    totals[unit].net += slip.net
    totals[unit].employer += slip.employer.total
  }
  return totals
}
