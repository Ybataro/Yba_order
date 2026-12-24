/** 年終獎金專區：歷年發放紀錄 ＋ 依在職月數、年資、職位、表現按比例推算建議金額 */
import { useEffect, useMemo, useState } from 'react'
import { money, UNIT_LABEL, UNITS, type MonthInput, type PayProfile } from '@/lib/payroll'
import { bonusLabel, bonusMonths, defaultPositionCoef, DEFAULT_SENIORITY_STEP_PCT, planBonusPayout, serviceYears, suggestBonus, withBonus } from '@/lib/payrollBonus'
import { loadBonus, saveBonus, type BonusRow, type PayRow } from './data'
import { Field, Heading, NumberInput, Sheet } from './ui'

type SavedRow = BonusRow & { id: string }
type Override = { pos?: number; perf?: number; amount?: number }

// 歷史另有已結束的西門店與無法歸店的人
const UNIT_NAME: Record<string, string> = { ...UNIT_LABEL, ximen: '西門店', other: '其他' }
const UNIT_ORDER: string[] = [...UNITS, 'ximen', 'other']

const groupByUnit = <T extends { unit: string }>(list: T[]) =>
  UNIT_ORDER.map((unit) => ({ unit, items: list.filter((x) => x.unit === unit) })).filter((g) => g.items.length > 0)

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)

export default function BonusSheet({ profiles, rows: payRows, month, onApply, attempt, busy, onClose }: {
  profiles: PayProfile[]
  /** 薪資頁目前月份的名單，年終金額寫進這個月的加項 */
  rows: PayRow[]
  month: string
  onApply: (items: { profileId: string; input: MonthInput }[]) => Promise<boolean>
  attempt: (action: () => Promise<void>, done?: string) => Promise<boolean>
  busy: boolean
  onClose: () => void
}) {
  const [saved, setSaved] = useState<SavedRow[] | null>(null)
  const [error, setError] = useState('')
  const [year, setYear] = useState<number | null>(null)
  const [editing, setEditing] = useState(false)
  const [showLeft, setShowLeft] = useState(false)
  const [poolInput, setPoolInput] = useState<number | null>(null)
  const [stepPct, setStepPct] = useState(DEFAULT_SENIORITY_STEP_PCT)
  const [override, setOverride] = useState<Record<string, Override>>({})

  const apply = (list: SavedRow[]) => {
    setSaved(list)
    setYear((y) => y ?? (list.length ? Math.max(...list.map((r) => r.year)) : new Date().getFullYear() - 1) + 1)
  }
  useEffect(() => {
    let alive = true
    loadBonus()
      .then((list) => { if (alive) apply(list) })
      .catch((e: Error) => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [])

  const rows = saved ?? []
  // 歷年比較只算正式年終；補發（有備註的列）不混進去，免得該年看起來暴增、隔年暴跌
  const regular = rows.filter((r) => !r.note)
  const totalOf = (y: number) => sum(regular.filter((r) => r.year === y).map((r) => r.amount))
  const savedYears = [...new Set(rows.map((r) => r.year))].sort((a, b) => a - b)
  const planningYear = (savedYears.at(-1) ?? new Date().getFullYear() - 1) + 1
  const years = [...savedYears, planningYear]

  const savedOfYear = rows.filter((r) => r.year === year)
  const planning = savedOfYear.length === 0
  const lastTotal = year === null ? 0 : totalOf(year - 1)
  const pool = poolInput ?? lastTotal

  const pick = (y: number) => {
    setYear(y); setEditing(false); setPoolInput(null); setOverride({})
  }
  const patch = (key: string, change: Override) => setOverride((o) => ({ ...o, [key]: { ...o[key], ...change } }))

  /** 試算：列出該年度在職過的人，建議金額依比例分配；實發沒手動改就跟著建議走 */
  const plan = useMemo(() => {
    if (year === null || !planning) return []
    const yearEnd = `${year}-12-31`
    const people = profiles
      .map((p) => ({ p, months: bonusMonths(year, p.data.hireDate, p.data.leaveDate) }))
      .filter((x) => x.months > 0)
      .map(({ p, months }) => {
        const key = `${p.unit}|${p.fullName}`
        const left = !!p.data.leaveDate && p.data.leaveDate <= yearEnd
        const o = override[key] ?? {}
        return {
          key, unit: p.unit as string, name: p.fullName, months, left,
          years: serviceYears(year, p.data.hireDate),
          pos: o.pos ?? defaultPositionCoef(p.data.title, p.data.payType, p.data.hireDate),
          perf: o.perf ?? (left ? 0 : 1),
        }
      })
    const suggested = suggestBonus(pool, people, stepPct)
    return people
      .map((x, i) => ({ ...x, suggested: suggested[i], amount: override[x.key]?.amount ?? suggested[i] }))
      .sort((a, b) => Number(a.left) - Number(b.left)) // 已離職的排到各店最後
  }, [year, planning, profiles, override, pool, stepPct])

  const lastYearAmount = (name: string) =>
    year === null ? 0 : sum(rows.filter((r) => r.year === year - 1 && r.name === name).map((r) => r.amount))

  const savedAmount = (r: SavedRow) => override[r.id]?.amount ?? r.amount

  const payload: BonusRow[] = planning
    ? plan.filter((x) => x.amount > 0).map((x) => ({
      year: year!, unit: x.unit, name: x.name, amount: x.amount, pos_coef: x.pos, perf_coef: x.perf, note: '',
    }))
    : savedOfYear.map((r) => ({ year: r.year, unit: r.unit, name: r.name, amount: savedAmount(r), pos_coef: r.pos_coef, perf_coef: r.perf_coef, note: r.note }))
  const payloadTotal = sum(payload.map((r) => r.amount))
  const extraTotal = sum(payload.filter((r) => r.note).map((r) => r.amount))
  const canEdit = planning || editing

  // 寫入薪資：只用已儲存的正式年終（不含補發），不用畫面上還沒存的修改
  const payout = planBonusPayout(
    year ?? 0,
    savedOfYear.filter((r) => !r.note),
    payRows.map((r) => ({ id: r.profile.id, name: r.profile.fullName, unit: r.profile.unit, locked: r.locked, adjustments: r.input.adjustments })),
  )
  const writePayout = () => onApply(payout.pending.map((x) => {
    const row = payRows.find((r) => r.profile.id === x.id)!
    return { profileId: x.id, input: withBonus(row.input, year!, x.amount) }
  }))

  const submit = async () => {
    const ok = await attempt(async () => { await saveBonus(payload); apply(await loadBonus()) }, '年終獎金已儲存')
    if (ok) { setEditing(false); setOverride({}); setPoolInput(null) }
  }

  const chip = 'text-[11px] rounded-tag bg-surface-section px-1.5 py-0.5 text-brand-mocha'
  const leavers = plan.filter((x) => x.left)
  type PlanPerson = (typeof plan)[number]
  const renderGroups = (list: PlanPerson[]) =>
    groupByUnit(list).map((g) => (
      <div key={g.unit}>
        <Heading aside={<span className="text-xs text-brand-lotus tabular-nums">實發 {money(sum(g.items.map((x) => x.amount)))}</span>}>
          {UNIT_NAME[g.unit]}
        </Heading>
        <ul className="space-y-2">
          {g.items.map((x) => (
            <li key={x.key} className={`rounded-card border border-gray-100 p-3 space-y-2 ${x.left ? 'bg-gray-50' : ''}`}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-semibold text-brand-oak">
                  {x.name}{x.left && <span className={`${chip} ml-2 font-normal`}>已離職</span>}
                </p>
                <p className="text-[11px] text-brand-lotus tabular-nums">年資 {x.years} 年・在職 {Number(x.months.toFixed(1))} 月・去年 {lastYearAmount(x.name) ? money(lastYearAmount(x.name)) : '—'}</p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Field label="職位"><NumberInput value={x.pos} onChange={(n) => patch(x.key, { pos: n })} step="0.1" /></Field>
                <Field label="表現"><NumberInput value={x.perf} onChange={(n) => patch(x.key, { perf: n })} step="0.1" /></Field>
                <Field label="實發" hint={`建議 ${money(x.suggested)}`}>
                  <NumberInput value={x.amount} onChange={(n) => patch(x.key, { amount: n })} step="100" />
                </Field>
              </div>
            </li>
          ))}
        </ul>
      </div>
    ))

  return (
    <Sheet title="年終獎金" subtitle="年度＝獎金所屬的營業年度（隔年年初發放）" onClose={onClose}
      footer={canEdit && year !== null ? (
        <button onClick={submit} disabled={busy || payload.length === 0} className="btn-primary !h-11 disabled:opacity-40">
          {busy ? '儲存中…' : `儲存 ${payload.length} 人・合計 ${money(payloadTotal)}`}
        </button>
      ) : undefined}>
      {error && <p className="text-sm text-status-danger">讀取失敗：{error}</p>}
      {saved === null && !error && <p className="text-sm text-brand-lotus">讀取中…</p>}

      {saved !== null && year !== null && (
        <>
          <section>
            <Heading>歷年發放</Heading>
            <table className="w-full text-sm tabular-nums text-brand-oak">
              <thead>
                <tr className="text-xs text-brand-lotus">
                  <th className="text-left font-normal pb-1">年度</th><th className="text-right font-normal">人數</th>
                  <th className="text-right font-normal">總額</th><th className="text-right font-normal">較前一年</th>
                </tr>
              </thead>
              <tbody>
                {years.map((y) => {
                  const count = regular.filter((r) => r.year === y && r.amount > 0).length
                  const previous = totalOf(y - 1)
                  const change = count > 0 && previous > 0 ? Math.round((totalOf(y) / previous - 1) * 100) : null
                  return (
                    <tr key={y} onClick={() => pick(y)} className={`border-t border-gray-100 cursor-pointer ${y === year ? 'bg-surface-section font-semibold' : ''}`}>
                      <td className="py-2 pl-1">{y}{y === planningYear && count === 0 ? '（試算）' : ''}</td>
                      <td className="text-right">{count || '—'}</td>
                      <td className="text-right">{count ? money(totalOf(y)) : '—'}</td>
                      <td className={`text-right pr-1 ${change !== null && change < 0 ? 'text-status-danger' : 'text-brand-lotus'}`}>
                        {change === null ? '' : `${change > 0 ? '+' : ''}${change}%`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>

          {planning ? (
            <section className="space-y-4">
              <Heading>{year} 年度・試算</Heading>
              <div className="grid grid-cols-2 gap-3">
                <Field label="年度獎金總額" hint={lastTotal ? `去年 ${money(lastTotal)}` : undefined}>
                  <NumberInput value={pool} onChange={setPoolInput} step="1000" />
                </Field>
                <Field label="年資加成 %／年" hint="最多算 10 年">
                  <NumberInput value={stepPct} onChange={setStepPct} step="1" />
                </Field>
              </div>
              <p className="text-xs text-brand-lotus leading-relaxed">
                建議金額＝總額依「在職月數 × 年資加成 × 職位 × 表現」的比例分配，四捨五入到百位。總額預設為去年實發；盈餘統計資料建立後可再加入參考。
                工讀預設職位 0.1、店長／領班 1.2；已離職者表現預設 0（不發），要發請改成 1。實發沒手動改就跟著建議走。
              </p>
              {renderGroups(plan.filter((x) => !x.left))}
              {leavers.length > 0 && (
                <div className="space-y-4">
                  <button onClick={() => setShowLeft((v) => !v)} aria-expanded={showLeft}
                    className="flex w-full items-center justify-between rounded-card bg-surface-section px-3 py-2.5 text-sm text-brand-mocha">
                    <span>已離職 {leavers.length} 人・實發 {money(sum(leavers.map((x) => x.amount)))}</span>
                    <span className="text-xs text-status-info">{showLeft ? '收合' : '展開'}</span>
                  </button>
                  {showLeft && renderGroups(leavers)}
                </div>
              )}
              <p className="text-xs text-brand-lotus tabular-nums">
                實發合計 {money(payloadTotal)}・與總額差 {money(payloadTotal - pool)}
              </p>
            </section>
          ) : (
            <section className="space-y-4">
              <Heading aside={!editing && <button onClick={() => setEditing(true)} className="text-xs text-status-info">修改金額</button>}>
                {year} 年度・發放紀錄
              </Heading>
              {groupByUnit(savedOfYear).map((g) => (
                <div key={g.unit}>
                  <Heading aside={<span className="text-xs text-brand-lotus tabular-nums">{money(sum(g.items.map(savedAmount)))}</span>}>
                    {UNIT_NAME[g.unit]}
                  </Heading>
                  <ul>
                    {g.items.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-3 border-t border-gray-100 py-2 text-sm text-brand-oak">
                        <span>{r.name}{r.note && <span className={`${chip} ml-2`}>{r.note}</span>}</span>
                        {editing
                          ? <div className="w-32"><NumberInput value={savedAmount(r)} onChange={(n) => patch(r.id, { amount: n })} step="100" /></div>
                          : <span className="tabular-nums font-semibold">{money(r.amount)}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <p className="text-xs text-brand-lotus tabular-nums">
                合計 {money(payloadTotal)}{extraTotal > 0 && `（含補發 ${money(extraTotal)}）`}
              </p>

              {!editing && payout.pending.length + payout.written + payout.skipped.length > 0 && (
                <div className="rounded-card bg-surface-section p-3 space-y-2">
                  <Heading>寫入 {month} 薪資</Heading>
                  <p className="text-xs text-brand-lotus leading-relaxed">
                    寫入「{bonusLabel(year)}」到該月每個人的加項，會一起計入實領與薪資條；重複寫入只會更新金額，不會疊加。
                    要寫入別的月份，請先關閉視窗，在薪資頁改選月份。
                  </p>
                  {payout.skipped.length > 0 && (
                    <ul className="text-xs text-status-warning space-y-0.5">
                      {payout.skipped.map((x) => <li key={x.name}>{x.name} {money(x.amount)}：{x.reason}，沒有寫入</li>)}
                    </ul>
                  )}
                  <button onClick={writePayout} disabled={busy || payout.pending.length === 0} className="btn-secondary !h-11 disabled:opacity-40">
                    {payout.pending.length === 0
                      ? `已寫入 ${payout.written} 人`
                      : `寫入 ${payout.pending.length} 人・合計 ${money(sum(payout.pending.map((x) => x.amount)))}`}
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </Sheet>
  )
}
