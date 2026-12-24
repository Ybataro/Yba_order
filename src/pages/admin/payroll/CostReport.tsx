/** 人事成本報表：每月、每店的人事成本與公司負擔。只算已鎖定的月份 */
import { useEffect, useMemo, useState } from 'react'
import { money, UNIT_LABEL, UNITS, type PayProfile, type Unit } from '@/lib/payroll'
import { monthlyCost, yearOverYear, type SlipRecord } from '@/lib/payrollReport'
import { loadSlips } from './data'
import { Heading, Sheet } from './ui'

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)

export default function CostReport({ profiles, onClose }: { profiles: PayProfile[]; onClose: () => void }) {
  const [records, setRecords] = useState<SlipRecord[] | null>(null)
  const [error, setError] = useState('')
  const [pickedYear, setPickedYear] = useState<number | null>(null)
  const [pickedUnit, setPickedUnit] = useState<Unit | 'all'>('all')

  useEffect(() => {
    let alive = true
    loadSlips()
      .then((list) => { if (alive) setRecords(list) })
      .catch((e: Error) => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [])

  const withUnit = useMemo(() => {
    const unitOf = new Map(profiles.map((p) => [p.id, p.unit]))
    return (records ?? []).flatMap((r) => { const unit = unitOf.get(r.profile_id); return unit ? [{ ...r, unit }] : [] })
  }, [records, profiles])

  const years = [...new Set(withUnit.map((r) => Number(r.month.slice(0, 4))))].sort((a, b) => a - b)
  const year = pickedYear ?? years.at(-1) ?? null
  const unitsInYear = year === null ? [] : UNITS.filter((u) => monthlyCost(withUnit, year, u).length > 0)
  const unit = pickedUnit === 'all' || unitsInYear.includes(pickedUnit) ? pickedUnit : 'all'
  const lines = year === null ? [] : monthlyCost(withUnit, year, unit)
  const gross = sum(lines.map((l) => l.gross))
  const employer = sum(lines.map((l) => l.employer))
  const yoy = year === null ? null : yearOverYear(withUnit, year, unit)

  const chip = (active: boolean) => `h-8 rounded-tag px-3 text-sm ${active ? 'bg-brand-mocha text-white font-semibold' : 'bg-surface-section text-brand-mocha'}`

  return (
    <Sheet title="人事成本" subtitle="人事成本＝應付合計；公司負擔＝勞保＋健保＋勞退（雇主）。只算已鎖定的月份" onClose={onClose}>
      {error && <p className="text-sm text-status-danger">讀取失敗：{error}</p>}
      {records === null && !error && <p className="text-sm text-brand-lotus">讀取中…</p>}
      {records && year === null && <p className="py-6 text-center text-sm text-brand-lotus">還沒有已鎖定的月份</p>}

      {records && year !== null && (
        <>
          <div className="flex flex-wrap gap-2">
            {years.map((y) => <button key={y} onClick={() => setPickedYear(y)} aria-pressed={y === year} className={chip(y === year)}>{y}</button>)}
          </div>
          {unitsInYear.length > 1 && (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setPickedUnit('all')} aria-pressed={unit === 'all'} className={chip(unit === 'all')}>全部</button>
              {unitsInYear.map((u) => <button key={u} onClick={() => setPickedUnit(u)} aria-pressed={u === unit} className={chip(u === unit)}>{UNIT_LABEL[u]}</button>)}
            </div>
          )}

          <section>
            <Heading>{year} 年・{unit === 'all' ? '全部' : UNIT_LABEL[unit]}</Heading>
            <table className="w-full text-xs tabular-nums text-brand-oak">
              <thead>
                <tr className="text-brand-lotus">
                  <th className="text-left font-normal pb-1">月份</th><th className="text-right font-normal">人數</th>
                  <th className="text-right font-normal">人事成本</th><th className="text-right font-normal">公司負擔</th><th className="text-right font-normal">合計</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.month} className="border-t border-gray-100">
                    <td className="py-2">{Number(l.month.slice(5))} 月</td><td className="text-right">{l.people}</td>
                    <td className="text-right">{money(l.gross)}</td><td className="text-right">{money(l.employer)}</td>
                    <td className="text-right font-semibold">{money(l.gross + l.employer)}</td>
                  </tr>
                ))}
                <tr className="border-t border-brand-silver font-semibold">
                  <td className="py-2">合計</td><td className="text-right">均 {Math.round(sum(lines.map((l) => l.people)) / lines.length)}</td>
                  <td className="text-right">{money(gross)}</td><td className="text-right">{money(employer)}</td><td className="text-right">{money(gross + employer)}</td>
                </tr>
              </tbody>
            </table>
            {yoy?.pct != null && (
              <p className="mt-2 text-xs text-brand-lotus tabular-nums">
                與去年同期（共同 {yoy.months} 個月）比，人事成本 <span className={yoy.pct > 0 ? 'text-status-danger' : 'text-status-success'}>{yoy.pct > 0 ? '+' : ''}{yoy.pct}%</span>
                （{money(yoy.previous)} → {money(yoy.current)}）
              </p>
            )}
          </section>

          {unit === 'all' && unitsInYear.length > 1 && (
            <section>
              <Heading>各單位占比</Heading>
              <table className="w-full text-sm tabular-nums text-brand-oak">
                <tbody>
                  {unitsInYear.map((u) => {
                    const g = sum(monthlyCost(withUnit, year, u).map((l) => l.gross))
                    return (
                      <tr key={u} className="border-t border-gray-100">
                        <td className="py-2">{UNIT_LABEL[u]}</td><td className="text-right">{money(g)}</td>
                        <td className="w-14 text-right text-brand-lotus">{gross > 0 ? Math.round((g / gross) * 100) : 0}%</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </section>
          )}

          {year <= 2025 && (
            <p className="text-xs text-status-warning leading-relaxed">
              2024 年與部分 2025 年的勞保、健保公司負擔，Excel 薪資總表本來就沒有記載，所以「公司負擔」偏低，不是漏算。
            </p>
          )}
        </>
      )}
    </Sheet>
  )
}
