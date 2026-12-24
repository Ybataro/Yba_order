/** 單人當月輸入：打卡紙上的加班/遲到、時數、請假、一次性加扣。離開時自動儲存 */
import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react'
import {
  computeSlip, dayKindFromSchedule, leavePayDays, monthBounds, DAY_KIND_LABEL, PAID_LEAVE_TYPES, UNIT_LABEL,
  type DayKind, type DayRecord, type MonthInput, type Rates, money
} from '@/lib/payroll'
import { getLeaveTypeName } from '@/lib/leave'
import type { PayRow } from './data'
import { Heading, NumberInput, Sheet, TextInput } from './ui'

const KIND_ORDER: DayKind[] = ['weekday', 'restday', 'holiday']
const WEEKDAY_NAME = '日一二三四五六'
// 項目名稱照 Excel 薪資總表（2024–2026）最常出現的寫法
const QUICK_ADJUSTMENTS = [
  { label: '健檢補助', amount: 1100 },
  { label: '節日獎金', amount: 1000 },
  { label: '達標獎金', amount: 0 },
  { label: '計時獎金', amount: 0 },
  { label: '學習獎金', amount: 0 },
  { label: '帶領獎金', amount: 0 },
  { label: '特休結算', amount: 0 },
  { label: '交通津貼', amount: 0 },
  { label: '其他獎金', amount: 0 },
  { label: '颱風無薪假', amount: 0, deduct: true },
  { label: '預扣所得稅', amount: 0, deduct: true },
  { label: '其他扣款', amount: 0, deduct: true },
]
// 事假、病假、特休固定顯示；其餘假別有請（或系統查到）才出現，其他的從下拉新增
const BASIC_LEAVE_FIELDS = [['personalDays', '事假'], ['sickDays', '病假'], ['annualDays', '特休']] as const
const OPTIONAL_LEAVE_FIELDS = [['menstrualDays', '生理假'], ['familyDays', '家庭照顧假']] as const

export default function EntrySheet({ row, month, rates, position, total, onSave, onStep, onClose }: {
  row: PayRow
  month: string
  rates: Rates
  position: number
  total: number
  onSave: (profileId: string, input: MonthInput) => Promise<boolean>
  onStep: (delta: number) => void
  onClose: () => void
}) {
  const { profile, locked } = row
  const hourly = profile.data.payType === 'hourly'
  const [input, setInput] = useState<MonthInput>(row.input)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState({ day: 0, hours: 0, late: 0 })
  const [revealed, setRevealed] = useState<string[]>([])
  const dayRef = useRef<HTMLInputElement>(null)
  const slip = locked ? row.slip : computeSlip(profile, input, rates, month)
  const { lastDay } = monthBounds(month)
  // 其餘假別：有輸入、或系統假單有資料的才列出
  const paid = input.paidLeaves ?? {}
  const systemPaid = row.system?.paidLeaves ?? {}
  const listedLeaves = PAID_LEAVE_TYPES.filter((t) => t in paid || systemPaid[t] > 0)
  const leavePay = leavePayDays(profile.data.hireDate, input, month)
  const shownOptional = OPTIONAL_LEAVE_FIELDS.filter(([key]) => input[key] > 0 || (row.system?.[key] ?? 0) > 0 || revealed.includes(key))
  const leaveFields = [...BASIC_LEAVE_FIELDS, ...shownOptional]

  const change = (patch: Partial<MonthInput>) => {
    setInput((prev) => ({ ...prev, ...patch }))
    setDirty(true)
  }
  const changeDay = (index: number, patch: Partial<DayRecord>) =>
    change({ days: input.days.map((d, i) => (i === index ? { ...d, ...patch } : d)) })

  const draftDayValid = Number.isInteger(draft.day) && draft.day >= 1 && draft.day <= lastDay
  const draftReady = draftDayValid && (draft.hours > 0 || draft.late > 0)
  /** 打卡列還沒按加入就離開時，一併收進去 */
  const withDraft = (): MonthInput => {
    if (!draftReady) return input
    const record = { day: draft.day, kind: dayKindFromSchedule(row.marks[draft.day]), hours: draft.hours, lateMin: draft.late }
    return { ...input, days: [...input.days, record].sort((a, b) => a.day - b.day) }
  }
  const addDraft = () => {
    if (!draftReady) return
    change({ days: withDraft().days })
    setDraft({ day: 0, hours: 0, late: 0 })
    dayRef.current?.focus()
  }

  /** confirm = 按「儲存並下一位」：即使沒改動也存檔，代表這個人核對過了 */
  const leave = async (then: () => void, confirm = false) => {
    if (busy) return
    if (!locked && (dirty || draftReady || (confirm && !row.saved))) {
      setBusy(true)
      const next = withDraft()
      // 金額 0 的加扣列不存（否則「扣」的方向存檔後會遺失）
      const saved = await onSave(profile.id, { ...next, adjustments: next.adjustments.filter((a) => a.amount !== 0) })
      setBusy(false)
      if (!saved) return
    }
    then()
  }

  const weekdayName = (day: number) => (day ? WEEKDAY_NAME[new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`).getUTCDay()] : '')

  return (
    <Sheet
      onClose={() => leave(onClose)}
      title={<>{profile.fullName}<span className="ml-2 text-xs font-normal text-brand-lotus">{UNIT_LABEL[profile.unit]}{profile.data.title && `・${profile.data.title}`}・{position + 1}/{total}</span></>}
      subtitle={<>實領 <span className="text-xl font-bold font-num text-brand-oak tabular-nums">${money(slip.net)}</span>{locked && <span className="ml-2 text-status-warning">已鎖定，僅供查看</span>}</>}
      footer={<>
        <button onClick={() => leave(() => onStep(-1))} disabled={busy || position === 0} className="btn-secondary !w-14 flex items-center justify-center disabled:opacity-30" aria-label="上一位">
          <ChevronLeft size={20} />
        </button>
        <button onClick={() => leave(position + 1 < total ? () => onStep(1) : onClose, true)} disabled={busy} className="btn-primary !h-11 flex-1 flex items-center justify-center gap-1">
          {busy ? '儲存中…' : position + 1 < total ? <>{locked ? '下一位' : '儲存並下一位'}<ChevronRight size={18} /></> : '完成'}
        </button>
      </>}
    >
      {slip.warnings.length > 0 && (
        <ul className="rounded-input bg-status-warning/10 px-3 py-2 text-xs text-brand-oak space-y-0.5">
          {slip.warnings.map((w) => <li key={w}>⚠ {w}</li>)}
        </ul>
      )}

      {hourly && (
        <section>
          <Heading aside={!locked && (row.scheduled.weekday > 0 || row.scheduled.holiday > 0) && (
            <button onClick={() => change({ weekdayHours: row.scheduled.weekday, holidayHours: row.scheduled.holiday })} className="text-xs text-status-info">
              帶入排班 {row.scheduled.weekday}／{row.scheduled.holiday}
            </button>
          )}>上班時數</Heading>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-brand-mocha">平日（{profile.data.weekdayRate}/時）
              <NumberInput value={input.weekdayHours} disabled={locked} onChange={(v) => change({ weekdayHours: v })} />
            </label>
            <label className="text-xs text-brand-mocha">假日（{profile.data.holidayRate}/時）
              <NumberInput value={input.holidayHours} disabled={locked} onChange={(v) => change({ holidayHours: v })} />
            </label>
          </div>
        </section>
      )}

      <section>
        <Heading>打卡紀錄{hourly && <span className="ml-1 text-[11px] font-normal text-brand-lotus">加班只填超過 8 小時的部分</span>}</Heading>
        {!locked && (
          <div className="grid grid-cols-[1fr_1fr_1fr_44px] gap-2 items-end">
            <label className="text-[11px] text-brand-mocha">加班遲到日期
              <NumberInput inputRef={dayRef} value={draft.day} step="1" placeholder="日" onEnter={addDraft} onChange={(day) => setDraft((d) => ({ ...d, day }))} />
            </label>
            <label className="text-[11px] text-brand-mocha">加班(時)
              <NumberInput value={draft.hours} step="0.5" onEnter={addDraft} onChange={(hours) => setDraft((d) => ({ ...d, hours }))} />
            </label>
            <label className="text-[11px] text-brand-mocha">遲到(分)
              <NumberInput value={draft.late} step="1" onEnter={addDraft} onChange={(late) => setDraft((d) => ({ ...d, late }))} />
            </label>
            <button onClick={addDraft} disabled={!draftReady} aria-label="加入這一天" className="h-11 rounded-input bg-brand-mocha text-white flex items-center justify-center disabled:opacity-30">
              <Plus size={20} />
            </button>
          </div>
        )}
        {draft.day > 0 && !draftDayValid && <p className="mt-1 text-xs text-status-danger">日期要在 1–{lastDay}</p>}

        {input.days.length > 0 && (
          <ul className="mt-2 divide-y divide-gray-100 rounded-input border border-gray-100">
            {input.days.map((d, i) => (
              <li key={i} className="flex items-center gap-2 px-3 py-2 text-sm text-brand-oak">
                <span className="w-16 tabular-nums">{d.day ? <>{d.day} 日<span className="text-brand-lotus">({weekdayName(d.day)})</span></> : '合計'}</span>
                <button
                  disabled={locked}
                  onClick={() => changeDay(i, { kind: KIND_ORDER[(KIND_ORDER.indexOf(d.kind) + 1) % KIND_ORDER.length], label: undefined })}
                  className={`rounded-tag px-2 py-0.5 text-[11px] ${d.kind === 'weekday' ? 'bg-surface-section text-brand-mocha' : d.kind === 'restday' ? 'bg-status-info/15 text-status-info' : 'bg-status-danger/10 text-status-danger'}`}
                >
                  {d.label || DAY_KIND_LABEL[d.kind]}
                </button>
                <span className="flex-1 text-right tabular-nums">
                  {d.hours > 0 && `${d.kind === 'holiday' ? '出勤' : '加班'} ${d.hours} 時`}
                  {d.lateMin > 0 && <span className="ml-2 text-status-danger">遲到 {d.lateMin} 分</span>}
                </span>
                {!locked && (
                  <button onClick={() => change({ days: input.days.filter((_, j) => j !== i) })} aria-label="刪除" className="p-1 text-brand-silver active:text-status-danger">
                    <Trash2 size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {input.otLumpHours > 0 && (
          <p className="mt-2 flex items-center justify-between text-xs text-brand-mocha">
            <span>另有平日加班合計 {input.otLumpHours} 時（舊紀錄，整批 ×1.34）</span>
            {!locked && <button onClick={() => change({ otLumpHours: 0 })} className="text-status-danger">清除</button>}
          </p>
        )}
      </section>

      <section>
        <Heading aside={row.system && row.system.pending > 0 && <span className="text-[11px] text-status-warning">有 {row.system.pending} 筆假單未核准</span>}>請假（天）</Heading>
        <div className="grid grid-cols-3 gap-3">
          {leaveFields.map(([key, label]) => (
            <label key={key} className="text-xs text-brand-mocha">
              {label}
              {row.system && row.system[key] !== input[key] && !locked && (
                <button type="button" onClick={(e) => { e.preventDefault(); change({ [key]: row.system![key] }) }} className="ml-1 text-status-info">
                  系統 {row.system[key]}
                </button>
              )}
              <NumberInput value={input[key]} step="0.5" disabled={locked} onChange={(v) => change({ [key]: v })} />
            </label>
          ))}
          {listedLeaves.map((type) => (
            <label key={type} className="text-xs text-brand-mocha">
              {getLeaveTypeName(type)}
              {row.system && (systemPaid[type] ?? 0) !== (paid[type] ?? 0) && !locked && (
                <button type="button" className="ml-1 text-status-info"
                  onClick={(e) => {
                    e.preventDefault()
                    change({ paidLeaves: { ...paid, [type]: systemPaid[type] ?? 0 }, ...(type === 'maternity_leave' && { maternityStart: row.system!.maternityStart }) })
                  }}>
                  系統 {systemPaid[type] ?? 0}
                </button>
              )}
              <NumberInput value={paid[type] ?? 0} step="0.5" disabled={locked} onChange={(v) => change({ paidLeaves: { ...paid, [type]: v } })} />
            </label>
          ))}
        </div>
        {!locked && (
          <select value="" aria-label="新增其他假別"
            onChange={(e) => {
              const type = e.target.value
              if (OPTIONAL_LEAVE_FIELDS.some(([key]) => key === type)) setRevealed((prev) => [...prev, type])
              else change({ paidLeaves: { ...paid, [type]: paid[type] ?? 0 } })
            }}
            className="mt-2 h-9 rounded-input border border-gray-200 bg-white px-2 text-xs text-brand-mocha">
            <option value="">＋ 其他假別（婚假、喪假、產假…）</option>
            {OPTIONAL_LEAVE_FIELDS.filter(([key]) => !shownOptional.some(([shown]) => shown === key)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            {PAID_LEAVE_TYPES.filter((t) => !listedLeaves.includes(t)).map((t) => <option key={t} value={t}>{getLeaveTypeName(t)}</option>)}
          </select>
        )}
        {(paid.maternity_leave ?? 0) > 0 && (
          <label className="block mt-2 text-xs text-brand-mocha">產假開始日（判斷年資是否滿 6 個月）
            <TextInput type="date" disabled={locked} value={input.maternityStart ?? ''} onChange={(maternityStart) => change({ maternityStart })} />
          </label>
        )}
        {hourly && (leavePay.full > 0 || leavePay.half > 0) && (
          <div className="grid grid-cols-2 gap-3 mt-3">
            {leavePay.full > 0 && (
              <label className="text-xs text-brand-mocha">有薪假時數
                <NumberInput value={input.paidLeaveHours ?? leavePay.full * 8} step="0.5" disabled={locked} onChange={(v) => change({ paidLeaveHours: v })} />
              </label>
            )}
            {leavePay.half > 0 && (
              <label className="text-xs text-brand-mocha">半薪假時數
                <NumberInput value={input.halfLeaveHours ?? leavePay.half * 8} step="0.5" disabled={locked} onChange={(v) => change({ halfLeaveHours: v })} />
              </label>
            )}
          </div>
        )}
      </section>

      <section>
        <Heading>本月加扣</Heading>
        {!locked && (
          <div className="flex flex-wrap gap-2 mb-2">
            {QUICK_ADJUSTMENTS.map((q) => (
              <button key={q.label}
                onClick={() => change({ adjustments: [...input.adjustments, { label: q.label, amount: q.deduct ? -q.amount || -0 : q.amount }] })}
                className="rounded-tag border border-gray-200 px-2.5 py-1 text-xs text-brand-mocha active:bg-surface-section"
              >
                ＋{q.label}{q.amount > 0 && ` ${q.amount}`}
              </button>
            ))}
          </div>
        )}
        <ul className="space-y-2">
          {input.adjustments.map((a, i) => {
            const isDeduct = a.amount < 0 || Object.is(a.amount, -0)
            const update = (patch: Partial<typeof a>) => change({ adjustments: input.adjustments.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
            return (
              <li key={i} className="grid grid-cols-[1fr_52px_1fr_32px] gap-2 items-center">
                <TextInput value={a.label} disabled={locked} onChange={(label) => update({ label })} />
                <button disabled={locked} onClick={() => update({ amount: -a.amount })}
                  className={`h-11 rounded-input text-sm font-medium ${isDeduct ? 'bg-status-danger/10 text-status-danger' : 'bg-status-success/10 text-status-success'}`}>
                  {isDeduct ? '扣' : '加'}
                </button>
                <NumberInput value={Math.abs(a.amount)} disabled={locked} onChange={(v) => update({ amount: isDeduct ? -v : v })} />
                {!locked && (
                  <button onClick={() => change({ adjustments: input.adjustments.filter((_, j) => j !== i) })} aria-label="刪除" className="text-brand-silver">
                    <Trash2 size={15} />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      <section>
        <Heading>本月勞健保</Heading>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-brand-oak">
          {([['skipLabor', '本月不扣勞保'], ['skipHealth', '本月不扣健保']] as const).map(([key, text]) => (
            <label key={key} className="flex items-center gap-2">
              <input type="checkbox" disabled={locked} checked={!!input[key]} onChange={(e) => change({ [key]: e.target.checked })} className="h-4 w-4" />
              {text}
            </label>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-brand-lotus">勾選後該項不從薪資扣，公司負擔也不計（例如部分工時、當月加退保、由別處投保）。</p>
      </section>

      <section>
        <Heading>薪資明細</Heading>
        <dl className="rounded-input bg-surface-section px-3 py-2 text-sm">
          {slip.earnings.map((l, i) => (
            <div key={`e${i}`} className="flex justify-between gap-3 py-0.5 text-brand-oak">
              <dt>{l.label}{l.detail && <span className="ml-1 text-[11px] text-brand-lotus">{l.detail}</span>}</dt>
              <dd className="tabular-nums">{money(l.amount)}</dd>
            </div>
          ))}
          {slip.deductions.map((l, i) => (
            <div key={`d${i}`} className="flex justify-between gap-3 py-0.5 text-status-danger">
              <dt>{l.label}{l.detail && <span className="ml-1 text-[11px] opacity-70">{l.detail}</span>}</dt>
              <dd className="tabular-nums">−{money(l.amount)}</dd>
            </div>
          ))}
          <div className="flex justify-between border-t border-gray-200 mt-1 pt-1 font-semibold text-brand-oak">
            <dt>實領</dt><dd className="tabular-nums">{money(slip.net)}</dd>
          </div>
          <p className="text-[11px] text-brand-lotus mt-1">公司另負擔：勞保 {money(slip.employer.labor)}・健保 {money(slip.employer.health)}・勞退 {money(slip.employer.pension)}</p>
        </dl>
      </section>
    </Sheet>
  )
}
