/** 年終獎金：年度內在職月數、年資、依比例分配建議金額（純函式） */
import { employedDays } from './payroll'

/** 年資加成最多算到幾年 */
export const SENIORITY_CAP_YEARS = 10
/** 預設每滿一年加成 %（用 2024、2025 年度實發金額回測，誤差約 13～14%，沒加年資與職位約 20～25%） */
export const DEFAULT_SENIORITY_STEP_PCT = 5

/** 年度內的在職月數（可有小數：月中到職／離職按日數 ÷ 30） */
export function bonusMonths(year: number, hireDate: string, leaveDate: string): number {
  let days = 0
  for (let m = 1; m <= 12; m++) days += employedDays(`${year}-${String(m).padStart(2, '0')}`, hireDate, leaveDate)
  return days / 30
}

/** 到該年年底的整年年資；沒填到職日算 0 */
export function serviceYears(year: number, hireDate: string): number {
  if (!hireDate) return 0
  const [hireYear, hireMonth] = hireDate.split('-').map(Number)
  return Math.max(0, Math.floor((year * 12 + 12 - (hireYear * 12 + hireMonth)) / 12))
}

/** 職位係數預設：工讀（職稱含「工讀」，或時薪且沒填到職日）0.1、店長／領班 1.2、其餘 1。畫面上每個人都能改 */
export function defaultPositionCoef(title: string, payType: 'monthly' | 'hourly', hireDate: string): number {
  if (title.includes('工讀') || (payType === 'hourly' && !hireDate)) return 0.1
  if (title.includes('店長') || title.includes('領班')) return 1.2
  return 1
}

export interface BonusPerson {
  months: number
  years: number
  pos: number
  perf: number
}

export const bonusLabel = (year: number) => `${year}年度年終獎金`

export interface PayoutTarget {
  id: string
  name: string
  unit: string
  locked: boolean
  adjustments: { label: string; amount: number }[]
}

/**
 * 把某年度已儲存的年終獎金對到當月薪資名單：
 * 先比姓名＋單位，單位對不上時姓名只有一人才採用；已鎖定、對不到的列入 skipped 讓人手動處理。
 * pending ＝ 還沒寫入或金額不同的人（同項目名稱重複寫入會覆蓋，不會疊加）
 */
export function planBonusPayout(
  year: number,
  bonus: { unit: string; name: string; amount: number }[],
  targets: PayoutTarget[],
) {
  const label = bonusLabel(year)
  const pending: { id: string; name: string; amount: number }[] = []
  const skipped: { name: string; amount: number; reason: '已鎖定' | '不在本月名單' }[] = []
  let written = 0
  for (const b of bonus.filter((x) => x.amount > 0)) {
    const hits = targets.filter((t) => t.name === b.name)
    const target = hits.find((t) => t.unit === b.unit) ?? (hits.length === 1 ? hits[0] : undefined)
    if (!target) skipped.push({ name: b.name, amount: b.amount, reason: '不在本月名單' })
    else if (target.locked) skipped.push({ name: b.name, amount: b.amount, reason: '已鎖定' })
    else if (target.adjustments.some((a) => a.label === label && a.amount === b.amount)) written++
    else pending.push({ id: target.id, name: b.name, amount: b.amount })
  }
  return { pending, skipped, written }
}

/** 當月加項加入年終獎金；同名稱的舊項目先移除 */
export const withBonus = <T extends { adjustments: { label: string; amount: number }[] }>(input: T, year: number, amount: number): T => ({
  ...input,
  adjustments: [...input.adjustments.filter((a) => a.label !== bonusLabel(year)), { label: bonusLabel(year), amount }],
})

/** 權重 ＝ 在職月數/12 × (1＋年資加成) × 職位 × 表現；總額照權重比例分，四捨五入到百位 */
export function suggestBonus(pool: number, people: BonusPerson[], seniorityStepPct: number): number[] {
  const weights = people.map((p) => (p.months / 12) * (1 + (seniorityStepPct / 100) * Math.min(p.years, SENIORITY_CAP_YEARS)) * p.pos * p.perf)
  const sum = weights.reduce((a, b) => a + b, 0)
  return weights.map((w) => (sum > 0 ? Math.round((pool * w) / sum / 100) * 100 : 0))
}
