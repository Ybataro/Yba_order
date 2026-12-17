/** 批次加入：同一天出勤、或同一筆獎金/扣款，一次套用到多人。重複套用會覆蓋不會疊加 */
import { useState } from 'react'
import { monthBounds, UNIT_LABEL, UNITS, type MonthInput } from '@/lib/payroll'
import type { PayRow } from './data'
import { Field, Heading, NumberInput, Select, Sheet, TextInput } from './ui'

const HOLIDAY_LABELS = ['國定假日出勤', '投票日出勤', '颱風出勤'] as const

export default function BatchSheet({ rows, month, onApply, onClose }: {
  rows: PayRow[]
  month: string
  onApply: (items: { profileId: string; input: MonthInput }[]) => Promise<boolean>
  onClose: () => void
}) {
  const [mode, setMode] = useState<'holiday' | 'amount'>('holiday')
  const [day, setDay] = useState(0)
  const [holidayLabel, setHolidayLabel] = useState<string>(HOLIDAY_LABELS[0])
  const [hours, setHours] = useState(8)
  const [label, setLabel] = useState('節日獎金')
  const [amount, setAmount] = useState(0)
  const [direction, setDirection] = useState<'add' | 'deduct'>('add')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  const open = rows.filter((r) => !r.locked)
  const dayValid = Number.isInteger(day) && day >= 1 && day <= monthBounds(month).lastDay
  const ready = picked.size > 0 && (mode === 'holiday' ? dayValid && hours > 0 : amount > 0 && label.trim() !== '')

  const toggle = (ids: string[]) => setPicked((prev) => {
    const next = new Set(prev)
    const allOn = ids.every((id) => next.has(id))
    for (const id of ids) {
      if (allOn) next.delete(id)
      else next.add(id)
    }
    return next
  })

  const apply = async () => {
    setBusy(true)
    const items = open.filter((r) => picked.has(r.profile.id)).map((r) => {
      const input: MonthInput = mode === 'holiday'
        ? {
            ...r.input,
            days: [
              ...r.input.days.filter((d) => !(d.kind === 'holiday' && d.day === day)),
              { day, kind: 'holiday' as const, hours, lateMin: 0, label: holidayLabel },
            ].sort((a, b) => a.day - b.day),
          }
        : {
            ...r.input,
            adjustments: [
              ...r.input.adjustments.filter((a) => a.label !== label.trim()),
              { label: label.trim(), amount: direction === 'add' ? amount : -amount },
            ],
          }
      return { profileId: r.profile.id, input }
    })
    const ok = await onApply(items)
    setBusy(false)
    if (ok) onClose()
  }

  return (
    <Sheet title="批次加入" subtitle="同一天出勤或同一筆獎金，勾選後一次套用" onClose={onClose}
      footer={<button onClick={apply} disabled={!ready || busy} className="btn-primary !h-11 disabled:opacity-40">{busy ? '套用中…' : `套用到 ${picked.size} 人`}</button>}>
      <div className="grid grid-cols-2 gap-2">
        {([['holiday', '假日出勤'], ['amount', '獎金／扣款']] as const).map(([key, text]) => (
          <button key={key} onClick={() => setMode(key)}
            className={`h-10 rounded-btn text-sm font-semibold ${mode === key ? 'bg-brand-mocha text-white' : 'bg-surface-section text-brand-mocha'}`}>
            {text}
          </button>
        ))}
      </div>

      {mode === 'holiday' ? (
        <div className="grid grid-cols-[72px_1fr_72px] gap-3">
          <Field label="幾號"><NumberInput value={day} step="1" placeholder="日" onChange={setDay} /></Field>
          <Field label="類別"><Select value={holidayLabel} onChange={setHolidayLabel} options={HOLIDAY_LABELS.map((v) => ({ value: v, label: v }))} /></Field>
          <Field label="時數"><NumberInput value={hours} step="0.5" onChange={setHours} /></Field>
          {holidayLabel === '投票日出勤' && <p className="col-span-3 text-xs text-status-warning">往年央廚投票日算 6 小時、門市 8 小時，請分兩次套用。</p>}
        </div>
      ) : (
        <div className="grid grid-cols-[1fr_88px_1fr] gap-3">
          <Field label="項目名稱"><TextInput value={label} onChange={setLabel} /></Field>
          <Field label="加／扣"><Select value={direction} onChange={setDirection} options={[{ value: 'add', label: '加' }, { value: 'deduct', label: '扣' }]} /></Field>
          <Field label="金額"><NumberInput value={amount} onChange={setAmount} /></Field>
        </div>
      )}

      <section>
        <Heading aside={<button onClick={() => toggle(open.map((r) => r.profile.id))} className="text-xs text-status-info">全部</button>}>套用對象</Heading>
        {UNITS.map((unit) => {
          const members = open.filter((r) => r.profile.unit === unit)
          if (members.length === 0) return null
          return (
            <div key={unit} className="mb-3">
              <button onClick={() => toggle(members.map((r) => r.profile.id))} className="mb-1.5 text-xs font-semibold text-status-info">{UNIT_LABEL[unit]}（全選）</button>
              <div className="flex flex-wrap gap-2">
                {members.map((r) => (
                  <button key={r.profile.id} onClick={() => toggle([r.profile.id])} aria-pressed={picked.has(r.profile.id)}
                    className={`rounded-tag px-3 py-1.5 text-sm ${picked.has(r.profile.id) ? 'bg-brand-mocha text-white' : 'border border-gray-200 text-brand-mocha'}`}>
                    {r.profile.fullName}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </section>
    </Sheet>
  )
}
