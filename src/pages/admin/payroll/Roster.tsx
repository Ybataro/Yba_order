/** 人員總表（含已離職）＋ 個人薪資歷程。薪資歷程只讀已鎖定的薪資單 */
import { useEffect, useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { money, UNIT_LABEL, UNITS, type PayProfile, type Unit } from '@/lib/payroll'
import { groupPeople, personYears, salaryChanges, tenureText, type Person, type SlipRecord } from '@/lib/payrollReport'
import { loadSlips } from './data'
import { Heading, Sheet } from './ui'

const chip = 'text-[11px] rounded-tag bg-surface-section px-1.5 py-0.5 text-brand-mocha'
const unitPath = (p: Person) => p.units.map((u) => UNIT_LABEL[u]).join(' → ')

export default function Roster({ profiles, onClose }: { profiles: PayProfile[]; onClose: () => void }) {
  const [today] = useState(() => new Date().toLocaleDateString('sv-SE'))
  const [query, setQuery] = useState('')
  const [showLeft, setShowLeft] = useState(false)
  const [person, setPerson] = useState<Person | null>(null)

  const people = useMemo(() => groupPeople(profiles, today), [profiles, today])
  const activeCount = people.filter((p) => p.active).length
  const leftCount = people.length - activeCount

  // 搜尋時不管開關，已離職的也要找得到
  const searching = query.trim() !== ''
  const matched = people.filter((p) => p.name.includes(query.trim()))
  const active = matched.filter((p) => p.active)
  const left = matched.filter((p) => !p.active).sort((a, b) => b.leaveDate.localeCompare(a.leaveDate))

  const row = (p: Person) => (
    <li key={p.name}>
      <button onClick={() => setPerson(p)} className="flex w-full items-center gap-2 border-t border-gray-100 py-2.5 text-left active:bg-surface-section">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-brand-oak">{p.name}</span>
          <span className="block text-[11px] text-brand-lotus">
            {unitPath(p)}・{p.hireDate ? `${p.hireDate} 到職` : '到職日未填'}
            {p.active ? `・年資 ${tenureText(p.hireDate, '', today)}` : `・${p.leaveDate} 離職（在職 ${tenureText(p.hireDate, p.leaveDate, today)}）`}
          </span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-brand-silver" />
      </button>
    </li>
  )

  return (
    <>
      <Sheet title="人員總表" subtitle={`在職 ${activeCount} 人・已離職 ${leftCount} 人（轉店的人合併為一人）`} onClose={onClose}>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜尋姓名" aria-label="搜尋姓名"
          className="w-full h-11 rounded-input border border-gray-200 bg-surface-input px-3 text-base outline-none focus:border-brand-lotus" />

        {UNITS.map((unit) => {
          const members = active.filter((p) => p.unit === unit)
          if (members.length === 0) return null
          return (
            <section key={unit}>
              <Heading aside={<span className="text-xs text-brand-lotus">{members.length} 人</span>}>{UNIT_LABEL[unit]}</Heading>
              <ul>{members.map(row)}</ul>
            </section>
          )
        })}

        {!searching && leftCount > 0 && (
          <button onClick={() => setShowLeft((v) => !v)} aria-expanded={showLeft}
            className="flex w-full items-center justify-between rounded-card bg-surface-section px-3 py-2.5 text-sm text-brand-mocha">
            <span>已離職 {leftCount} 人</span>
            <span className="text-xs text-status-info">{showLeft ? '收合' : '展開'}</span>
          </button>
        )}
        {(searching || showLeft) && left.length > 0 && (
          <section>
            <Heading aside={<span className="text-xs text-brand-lotus">{left.length} 人・最近離職的在前</span>}>已離職</Heading>
            <ul>{left.map(row)}</ul>
          </section>
        )}
        {searching && matched.length === 0 && <p className="py-6 text-center text-sm text-brand-lotus">找不到「{query.trim()}」</p>}
      </Sheet>

      {person && <PersonHistory person={person} profiles={profiles} today={today} onClose={() => setPerson(null)} />}
    </>
  )
}

function PersonHistory({ person, profiles, today, onClose }: { person: Person; profiles: PayProfile[]; today: string; onClose: () => void }) {
  const [records, setRecords] = useState<SlipRecord[] | null>(null)
  const [error, setError] = useState('')
  const idKey = person.profileIds.join(',')

  useEffect(() => {
    let alive = true
    loadSlips(idKey.split(','))
      .then((list) => { if (alive) setRecords(list) })
      .catch((e: Error) => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [idKey])

  const unitOf = useMemo(() => Object.fromEntries(profiles.map((p) => [p.id, p.unit])) as Record<string, Unit>, [profiles])
  const years = records ? personYears(records) : []
  const changes = records ? salaryChanges(records) : {}
  const monthsDesc = records ? [...records].sort((a, b) => b.month.localeCompare(a.month)) : []

  return (
    <Sheet title={person.name}
      subtitle={`${unitPath(person)}・${person.hireDate ? `${person.hireDate} 到職` : '到職日未填'}${person.active ? '' : `・${person.leaveDate} 離職`}・${person.active ? '年資' : '在職'} ${tenureText(person.hireDate, person.leaveDate, today)}`}
      onClose={onClose}>
      {error && <p className="text-sm text-status-danger">讀取失敗：{error}</p>}
      {records === null && !error && <p className="text-sm text-brand-lotus">讀取中…</p>}
      {records?.length === 0 && <p className="py-6 text-center text-sm text-brand-lotus">還沒有已鎖定的薪資單（月份鎖定後才會出現在這裡）</p>}

      {records && records.length > 0 && (
        <>
          <section>
            <Heading>每年合計</Heading>
            <table className="w-full text-sm tabular-nums text-brand-oak">
              <thead>
                <tr className="text-xs text-brand-lotus">
                  <th className="text-left font-normal pb-1">年度</th><th className="text-right font-normal">月數</th>
                  <th className="text-right font-normal">應付</th><th className="text-right font-normal">實領</th>
                </tr>
              </thead>
              <tbody>
                {years.map((y) => (
                  <tr key={y.year} className="border-t border-gray-100">
                    <td className="py-2">{y.year}</td><td className="text-right">{y.months}</td>
                    <td className="text-right">{money(y.gross)}</td><td className="text-right font-semibold">{money(y.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <Heading aside={<span className="text-xs text-brand-lotus">{records.length} 個月</span>}>逐月</Heading>
            <ul>
              {monthsDesc.map((r) => (
                <li key={`${r.month}-${r.profile_id}`} className="border-t border-gray-100 py-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm text-brand-oak">
                      {r.month}{person.units.length > 1 && <span className={`${chip} ml-2`}>{UNIT_LABEL[unitOf[r.profile_id]]}</span>}
                    </span>
                    <span className="text-sm font-semibold tabular-nums text-brand-oak">{money(r.slip.net)}</span>
                  </div>
                  <div className="flex items-baseline justify-between gap-3 text-[11px] text-brand-lotus tabular-nums">
                    <span className="text-status-info">{changes[r.month]?.join('・')}</span>
                    <span className="shrink-0">應付 {money(r.slip.gross)}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <p className="text-xs text-brand-lotus leading-relaxed">
            只列已鎖定的月份。標示「投保薪資」「本薪」是和上個月比有變動。
            {person.hireDate && person.hireDate < '2024-01-01' && '系統內的薪資紀錄最早從 2024 年 1 月起（匯入的 Excel 薪資總表範圍），更早的沒有。'}
          </p>
        </>
      )}
    </Sheet>
  )
}
