/** 薪資頁的資料存取。薪資表的 RLS 只放行「已解鎖的管理者」 */
import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabase'
import { calcHours } from '@/lib/schedule'
import {
  computeSlip, emptyInput, emptyProfileData, employedDays, leaveDaysInMonth, leaveYearToDate, monthBounds, unitTotals, UNIT_LABEL, UNITS,
  type LeaveRecord, type MonthInput, type PayProfile, type RateVersion, type Rates, type ScheduleMark, type Slip, type Unit,
} from '@/lib/payroll'
import type { SlipRecord } from '@/lib/payrollReport'

export interface SavedMonth {
  profile_id: string
  input: Partial<MonthInput>
  slip: Slip | null
  locked_at: string | null
}

export interface ScheduleRow extends ScheduleMark {
  staff_id: string
  shift_type_id: string | null
  custom_start: string | null
  custom_end: string | null
}

export interface PayrollData {
  profiles: PayProfile[]
  rates: RateVersion[]
  months: Record<string, SavedMonth>
  /** 當年度所有月份的輸入（算假別累計） */
  history: { month: string; profile_id: string; input: Partial<MonthInput> }[]
  leaves: (LeaveRecord & { staff_id: string })[]
  schedules: ScheduleRow[]
  shiftHours: Record<string, number>
  staff: { id: string; name: string; group_id: string }[]
}

export interface PayRow {
  profile: PayProfile
  input: MonthInput
  slip: Slip
  locked: boolean
  saved: boolean
  /** 系統假單/排班算出的請假天數；沒連到系統帳號則為 null */
  system: ReturnType<typeof leaveDaysInMonth> | null
  marks: Record<number, string | null>
  scheduled: { weekday: number; holiday: number }
  yearToDate: ReturnType<typeof leaveYearToDate>
}

const db = () => supabase!

function must<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data as T
}

export async function loadPayroll(month: string): Promise<PayrollData> {
  const { start, end } = monthBounds(month)
  const [profiles, rates, months, history, leaves, schedules, shifts, staff] = await Promise.all([
    db().from('payroll_profiles').select('id, staff_id, full_name, unit, sort_order, data').order('sort_order'),
    db().from('payroll_rates').select('effective_from, data, note').order('effective_from'),
    db().from('payroll_months').select('profile_id, input, slip, locked_at').eq('month', month),
    db().from('payroll_months').select('month, profile_id, input').gte('month', `${month.slice(0, 4)}-01`).lte('month', month),
    db().from('leave_requests').select('staff_id, leave_type, start_date, end_date, day_part, status').lte('start_date', end).gte('end_date', start),
    db().from('schedules').select('staff_id, date, attendance_type, shift_type_id, custom_start, custom_end').gte('date', start).lte('date', end).limit(3000),
    db().from('shift_types').select('id, start_time, end_time'),
    db().from('staff').select('id, name, group_id').eq('is_active', true).order('sort_order'),
  ])
  return {
    profiles: must(profiles).map((p) => ({
      id: p.id, staffId: p.staff_id, fullName: p.full_name, unit: p.unit as Unit, sortOrder: p.sort_order, data: p.data,
    })),
    rates: must(rates) as RateVersion[],
    months: Object.fromEntries((must(months) as SavedMonth[]).map((m) => [m.profile_id, m])),
    history: must(history) as PayrollData['history'],
    leaves: must(leaves) as PayrollData['leaves'],
    schedules: must(schedules) as ScheduleRow[],
    shiftHours: Object.fromEntries(must(shifts).map((s) => [s.id, calcHours(s.start_time, s.end_time)])),
    staff: must(staff) as PayrollData['staff'],
  }
}

/** 當月應列入的人：在職，或已經有當月紀錄 */
export function buildRows(data: PayrollData, month: string, rates: Rates): PayRow[] {
  // 已鎖定的月份只顯示當時有薪資單的人，避免事後新增的人混進舊月份
  const monthLocked = Object.values(data.months).some((m) => m.locked_at)
  return data.profiles
    .filter((p) => data.months[p.id] || (!monthLocked && employedDays(month, p.data.hireDate, p.data.leaveDate) > 0))
    .sort((a, b) => UNITS.indexOf(a.unit) - UNITS.indexOf(b.unit) || a.sortOrder - b.sortOrder)
    .map((profile) => {
      const saved = data.months[profile.id]
      const schedules = data.schedules.filter((s) => s.staff_id === profile.staffId)
      const system = profile.staffId
        ? leaveDaysInMonth(data.leaves.filter((l) => l.staff_id === profile.staffId), schedules, month)
        : null

      const prefill = emptyInput()
      if (system) {
        prefill.personalDays = system.personalDays
        prefill.sickDays = system.sickDays
        prefill.menstrualDays = system.menstrualDays
        prefill.familyDays = system.familyDays
        prefill.annualDays = system.annualDays
        prefill.paidLeaves = system.paidLeaves
        prefill.maternityStart = system.maternityStart
      }
      const input: MonthInput = saved ? { ...emptyInput(), ...saved.input } : prefill

      const marks: Record<number, string | null> = {}
      const scheduled = { weekday: 0, holiday: 0 }
      for (const s of schedules) {
        marks[Number(s.date.slice(8, 10))] = s.attendance_type
        if (s.attendance_type && s.attendance_type !== 'work' && s.attendance_type !== 'late_early') continue
        const hours = s.custom_start && s.custom_end ? calcHours(s.custom_start, s.custom_end)
          : s.shift_type_id ? data.shiftHours[s.shift_type_id] ?? 0 : 0
        const weekday = new Date(`${s.date}T00:00:00Z`).getUTCDay()
        scheduled[weekday === 0 || weekday === 6 ? 'holiday' : 'weekday'] += hours
      }

      const locked = !!saved?.locked_at
      const history = data.history.filter((h) => h.profile_id === profile.id && h.month !== month)
      return {
        profile, input, locked, saved: !!saved, system, marks, scheduled,
        yearToDate: leaveYearToDate(profile.data, [...history, { month, input }], month),
        slip: locked && saved.slip ? saved.slip : computeSlip(profile, input, rates, month),
      }
    })
}

export async function saveInputs(month: string, items: { profileId: string; input: MonthInput }[]) {
  must(await db().from('payroll_months').upsert(
    items.map((i) => ({ month, profile_id: i.profileId, input: i.input, updated_at: new Date().toISOString() })),
    { onConflict: 'month,profile_id' },
  ))
}

export async function lockMonth(month: string, rows: PayRow[]) {
  const now = new Date().toISOString()
  must(await db().from('payroll_months').upsert(
    rows.map((r) => ({ month, profile_id: r.profile.id, input: r.input, slip: r.slip, locked_at: now, updated_at: now })),
    { onConflict: 'month,profile_id' },
  ))
}

export async function unlockMonth(month: string) {
  must(await db().from('payroll_months').update({ slip: null, locked_at: null, updated_at: new Date().toISOString() }).eq('month', month))
}

export const newProfile = (sortOrder: number): PayProfile => ({
  id: crypto.randomUUID(), staffId: null, fullName: '', unit: 'lehua', sortOrder, data: emptyProfileData(),
})

export async function saveProfile(profile: PayProfile) {
  must(await db().from('payroll_profiles').upsert({
    id: profile.id, staff_id: profile.staffId, full_name: profile.fullName, unit: profile.unit,
    sort_order: profile.sortOrder, data: profile.data, updated_at: new Date().toISOString(),
  }))
}

export async function deleteProfile(id: string) {
  must(await db().from('payroll_profiles').delete().eq('id', id))
}

export async function saveRates(version: RateVersion) {
  must(await db().from('payroll_rates').upsert(version))
}

// ── 歷史薪資單（人員總表、個人歷程、人事成本報表用） ───────────────

/** 已鎖定的薪資單。伺服器單次回傳筆數有上限（鎖定月份越來越多），所以一直讀到空頁才停，不依賴上限是多少 */
export async function loadSlips(profileIds?: string[]): Promise<SlipRecord[]> {
  const records: SlipRecord[] = []
  for (;;) {
    let query = db().from('payroll_months').select('month, profile_id, slip').not('slip', 'is', null)
      .order('month').order('profile_id').range(records.length, records.length + 999)
    if (profileIds) query = query.in('profile_id', profileIds)
    const page = must(await query) as SlipRecord[]
    if (page.length === 0) return records
    records.push(...page)
  }
}

// ── 年終獎金 ────────────────────────────────────────────────

export interface BonusRow {
  year: number
  unit: string
  name: string
  amount: number
  pos_coef: number
  perf_coef: number
  note: string
}

export async function loadBonus(): Promise<(BonusRow & { id: string })[]> {
  const rows = must(await db().from('payroll_bonus').select('id, year, unit, name, amount, pos_coef, perf_coef, note').order('year').order('name')) as
    (BonusRow & { id: string })[]
  return rows.map((r) => ({ ...r, pos_coef: Number(r.pos_coef), perf_coef: Number(r.perf_coef) }))
}

export async function saveBonus(rows: BonusRow[]) {
  must(await db().from('payroll_bonus').upsert(
    rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })),
    { onConflict: 'year,unit,name,note' },
  ))
}

// ── 寫入盈餘統計 ────────────────────────────────────────────

// 南雅店已結束，盈餘統計沒有它的欄位
const EXPENSE_CATEGORY: Partial<Record<Unit, { labor: string; insurance: string | null }>> = {
  kitchen: { labor: 'k_labor', insurance: 'k_insurance' },
  lehua: { labor: 's_labor', insurance: 's_insurance' },
  xingnan: { labor: 'x_labor', insurance: 'x_insurance' },
}

export interface ExpenseChange {
  unit: Unit
  categoryId: string
  label: string
  before: number | null
  after: number
}

export async function previewExpenses(month: string, rows: PayRow[]): Promise<ExpenseChange[]> {
  const totals = unitTotals(rows.map((r) => ({ unit: r.profile.unit, slip: r.slip })))
  const existing = must(await db().from('monthly_expenses').select('store_id, category_id, amount').eq('year_month', month)) as
    { store_id: string; category_id: string; amount: number }[]
  const before = (unit: Unit, id: string) => existing.find((e) => e.store_id === unit && e.category_id === id)?.amount ?? null
  return UNITS.filter((u) => totals[u].people > 0).flatMap((unit) => {
    const ids = EXPENSE_CATEGORY[unit]
    if (!ids) return []
    const changes = [{ unit, categoryId: ids.labor, label: '人事成本', before: before(unit, ids.labor), after: totals[unit].gross }]
    if (ids.insurance) {
      changes.push({ unit, categoryId: ids.insurance, label: '勞健保費用', before: before(unit, ids.insurance), after: totals[unit].employer })
    }
    return changes
  })
}

export async function writeExpenses(month: string, changes: ExpenseChange[]) {
  must(await db().from('monthly_expenses').upsert(
    changes.map((c) => ({ store_id: c.unit, year_month: month, category_id: c.categoryId, amount: c.after, updated_at: new Date().toISOString() })),
    { onConflict: 'store_id,year_month,category_id' },
  ))
}

/** 鎖定本月，並把人事成本、勞健保費用同步到盈餘統計。鎖定成功後才寫；同步失敗只回傳原因，不讓鎖定回滾 */
export async function lockMonthAndSyncExpenses(month: string, rows: PayRow[]): Promise<string | null> {
  await lockMonth(month, rows)
  try {
    await writeExpenses(month, await previewExpenses(month, rows))
    return null
  } catch (e) {
    return (e as Error).message
  }
}

// ── 匯出 Excel（轉帳清單 + 明細） ───────────────────────────

export function exportPayroll(month: string, rows: PayRow[]) {
  const transfer = rows.map((r) => ({
    單位: UNIT_LABEL[r.profile.unit], 姓名: r.profile.fullName, 薪轉帳戶: r.profile.data.bankAccount, 實領薪資: r.slip.net,
  }))
  const detail = rows.flatMap((r) => [
    ...r.slip.earnings.map((l) => ({ 單位: UNIT_LABEL[r.profile.unit], 姓名: r.profile.fullName, 類別: '應付', 項目: l.label, 說明: l.detail ?? '', 金額: l.amount })),
    ...r.slip.deductions.map((l) => ({ 單位: UNIT_LABEL[r.profile.unit], 姓名: r.profile.fullName, 類別: '應扣', 項目: l.label, 說明: l.detail ?? '', 金額: l.amount })),
  ])
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(transfer), '轉帳清單')
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(detail), '明細')
  XLSX.writeFile(book, `薪資_${month}.xlsx`)
}
