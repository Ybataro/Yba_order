/** 人員總表、個人薪資歷程、人事成本報表用的整理函式（純函式，只讀已鎖定的薪資單） */
import type { PayProfile, Slip, Unit } from './payroll'

export interface SlipRecord {
  month: string
  profile_id: string
  slip: Slip
}

export interface Person {
  name: string
  /** 目前（或最後）所屬單位 */
  unit: Unit
  /** 待過的單位，照時間先後；轉過店的人不只一個 */
  units: Unit[]
  profileIds: string[]
  /** 最早的到職日；沒填為空字串 */
  hireDate: string
  /** 在職中為空字串，否則是最後一次離職日 */
  leaveDate: string
  active: boolean
}

const FAR_FUTURE = '9999-12-31'

/** 同姓名的設定檔視為同一個人（轉店的人每店各有一筆設定） */
export function groupPeople(profiles: PayProfile[], today: string): Person[] {
  const byName = new Map<string, PayProfile[]>()
  for (const p of profiles) byName.set(p.fullName, [...(byName.get(p.fullName) ?? []), p])
  return [...byName].map(([name, list]) => {
    const inService = (p: PayProfile) => !p.data.leaveDate || p.data.leaveDate >= today
    const timeline = [...list].sort((a, b) => (a.data.leaveDate || FAR_FUTURE).localeCompare(b.data.leaveDate || FAR_FUTURE))
    const active = list.some(inService)
    const hires = list.map((p) => p.data.hireDate).filter(Boolean).sort()
    return {
      name,
      unit: timeline[timeline.length - 1].unit,
      units: [...new Set(timeline.map((p) => p.unit))],
      profileIds: timeline.map((p) => p.id),
      hireDate: hires[0] ?? '',
      leaveDate: active ? '' : timeline[timeline.length - 1].data.leaveDate,
      active,
    }
  })
}

/** 年資文字。離職日當天仍算在職；沒填到職日回傳 — */
export function tenureText(hireDate: string, leaveDate: string, today: string): string {
  if (!hireDate) return '—'
  const lastDay = leaveDate && leaveDate < today ? leaveDate : today
  const [hy, hm, hd] = hireDate.split('-').map(Number)
  const [ly, lm, ld] = lastDay.split('-').map(Number)
  const end = new Date(Date.UTC(ly, lm - 1, ld + 1)) // 含最後一天，所以算到隔天
  const months = Math.max(0, end.getUTCFullYear() * 12 + end.getUTCMonth() - (hy * 12 + hm - 1) - (end.getUTCDate() < hd ? 1 : 0))
  if (months < 1) return '未滿 1 個月'
  const years = Math.floor(months / 12)
  return [years ? `${years} 年` : '', months % 12 ? `${months % 12} 個月` : ''].filter(Boolean).join(' ')
}

export interface CostLine {
  month: string
  people: number
  /** 人事成本＝應付合計，與盈餘統計寫入的定義相同 */
  gross: number
  /** 公司負擔＝勞保＋健保＋勞退（雇主） */
  employer: number
}

type CostRecord = SlipRecord & { unit: Unit }

/** 某年度每月的人事成本；沒有薪資單的月份不列 */
export function monthlyCost(records: CostRecord[], year: number, unit: Unit | 'all'): CostLine[] {
  const lines = new Map<string, CostLine>()
  for (const r of records) {
    if (!r.month.startsWith(`${year}-`) || (unit !== 'all' && r.unit !== unit)) continue
    const line = lines.get(r.month) ?? { month: r.month, people: 0, gross: 0, employer: 0 }
    line.people += 1
    line.gross += r.slip.gross
    line.employer += r.slip.employer.total
    lines.set(r.month, line)
  }
  return [...lines.values()].sort((a, b) => a.month.localeCompare(b.month))
}

/** 與去年同期比：只比今年有資料、去年同月也有資料的月份，避免拿半年對全年 */
export function yearOverYear(records: CostRecord[], year: number, unit: Unit | 'all') {
  const last = new Map(monthlyCost(records, year - 1, unit).map((l) => [l.month.slice(5), l.gross]))
  const shared = monthlyCost(records, year, unit).filter((l) => last.has(l.month.slice(5)))
  if (shared.length === 0) return null
  const current = shared.reduce((sum, l) => sum + l.gross, 0)
  const previous = shared.reduce((sum, l) => sum + (last.get(l.month.slice(5)) ?? 0), 0)
  return { months: shared.length, current, previous, pct: previous > 0 ? Math.round((current / previous - 1) * 100) : null }
}

/** 個人每年的合計，新的年度在前 */
export function personYears(records: SlipRecord[]) {
  const years = new Map<number, { year: number; months: number; gross: number; net: number }>()
  for (const r of records) {
    const year = Number(r.month.slice(0, 4))
    const row = years.get(year) ?? { year, months: 0, gross: 0, net: 0 }
    row.months += 1
    row.gross += r.slip.gross
    row.net += r.slip.net
    years.set(year, row)
  }
  return [...years.values()].sort((a, b) => b.year - a.year)
}

/**
 * 逐月比較，標出投保薪資、本薪有變動的月份（調薪、換級距）。
 * 到職月、離職月的本薪會按日數折算，所以只在前後兩個月都有、而且是相連月份時才比。
 */
export function salaryChanges(records: SlipRecord[]): Record<string, string[]> {
  const sorted = [...records].sort((a, b) => a.month.localeCompare(b.month))
  const changes: Record<string, string[]> = {}
  const base = (s: Slip) => s.earnings.find((l) => l.label === '本薪')?.amount ?? 0
  sorted.forEach((cur, i) => {
    const prev = sorted[i - 1]
    if (!prev || nextMonth(prev.month) !== cur.month) return
    const notes: string[] = []
    if (prev.slip.insured > 0 && cur.slip.insured > 0 && prev.slip.insured !== cur.slip.insured) {
      notes.push(`投保薪資 ${prev.slip.insured.toLocaleString()}→${cur.slip.insured.toLocaleString()}`)
    }
    if (base(prev.slip) > 0 && base(cur.slip) > 0 && base(prev.slip) !== base(cur.slip)) {
      notes.push(`本薪 ${base(prev.slip).toLocaleString()}→${base(cur.slip).toLocaleString()}`)
    }
    if (notes.length) changes[cur.month] = notes
  })
  return changes
}

function nextMonth(month: string) {
  const [y, m] = month.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
