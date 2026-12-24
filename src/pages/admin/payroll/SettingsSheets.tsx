/** 薪資設定（每人）與費率版本 */
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import {
  money, parseGrades, premiums, rocYear, UNIT_LABEL, UNITS,
  type Allowance, type GradeListKey, type HolidayDayBase, type NumericRateKey, type PayProfile, type PayType, type ProfileData, type Rates, type RateVersion, type Unit,
} from '@/lib/payroll'
import { Field, Heading, NumberInput, Select, Sheet, TextInput } from './ui'

export function ProfileSheet({ profile, isNew, rates, versions, month, staff, onSave, onDelete, onClose }: {
  profile: PayProfile
  isNew: boolean
  rates: Rates
  versions: RateVersion[]
  month: string
  staff: { id: string; name: string; group_id: string }[]
  onSave: (p: PayProfile) => Promise<boolean>
  onDelete: (id: string) => Promise<boolean>
  onClose: () => void
}) {
  const [draft, setDraft] = useState(profile)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const d = draft.data
  const set = (patch: Partial<ProfileData>) => setDraft((p) => ({ ...p, data: { ...p.data, ...patch } }))
  const setAllowance = (index: number, patch: Partial<Allowance>) =>
    set({ allowances: d.allowances.map((a, i) => (i === index ? { ...a, ...patch } : a)) })
  const monthly = d.payType === 'monthly'
  const parentalInvalid = !!d.parentalEnd && (!d.parentalStart || d.parentalEnd < d.parentalStart)
  const fee = premiums(d, rates)
  const carry = d.leaveCarry ?? { through: '', annual: 0, personal: 0, sick: 0 }

  const submit = async () => {
    setBusy(true)
    const ok = await onSave({
      ...draft,
      fullName: draft.fullName.trim(),
      data: { ...d, allowances: d.allowances.filter((a) => a.name.trim() && a.amount !== 0) },
    })
    setBusy(false)
    if (ok) onClose()
  }

  // 分級表年度：本月實際套用的版本；之後若已建立新年度版本一併提示
  const firstDay = `${month}-01`
  const current = [...versions].reverse().find((v) => v.effective_from <= firstDay)
  const next = versions.find((v) => v.effective_from > firstDay)
  const year = current ? rocYear(current.effective_from) : 0
  const yearMissing = !!current && Number(month.slice(0, 4)) - 1911 > year

  const grade = (label: string, key: 'laborGrade' | 'healthGrade' | 'pensionGrade', list: number[] | undefined, hint: string) => {
    const value = d[key]
    const unlisted = value > 0 && !list?.includes(value)
    return (
      <Field label={label}>
        <Select value={String(value)} onChange={(v) => set({ [key]: Number(v) })} options={[
          { value: '0', label: '不投保' },
          ...(unlisted ? [{ value: String(value), label: `${money(value)}（不在 ${year} 年表）` }] : []),
          ...(list ?? []).map((g) => ({ value: String(g), label: money(g) })),
        ]} />
        <span className={`block mt-1 text-[11px] ${unlisted ? 'text-status-warning' : 'text-brand-lotus'}`}>
          {unlisted ? `不在 ${year} 年分級表，請重選` : value > 0 ? hint : ''}
        </span>
      </Field>
    )
  }

  return (
    <Sheet title={isNew ? '新增人員' : `${profile.fullName} 薪資設定`} subtitle="改了之後，未鎖定的月份會自動重算" onClose={onClose}
      footer={<>
        {!isNew && (
          <button
            onClick={async () => {
              if (!confirmDelete) return setConfirmDelete(true)
              if (await onDelete(draft.id)) onClose()
            }}
            className="btn-secondary !w-auto px-4 !text-status-danger">
            {confirmDelete ? '再按一次刪除' : <Trash2 size={18} />}
          </button>
        )}
        <button onClick={submit} disabled={busy || !draft.fullName.trim() || parentalInvalid} className="btn-primary !h-11 flex-1 disabled:opacity-40">{busy ? '儲存中…' : '儲存'}</button>
      </>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="姓名"><TextInput value={draft.fullName} onChange={(fullName) => setDraft((p) => ({ ...p, fullName }))} /></Field>
        <Field label="職稱"><TextInput value={d.title} onChange={(title) => set({ title })} /></Field>
        <Field label="單位"><Select<Unit> value={draft.unit} onChange={(unit) => setDraft((p) => ({ ...p, unit }))} options={UNITS.filter((u) => u !== 'nanya' || draft.unit === 'nanya').map((u) => ({ value: u, label: UNIT_LABEL[u] }))} /></Field>
        <Field label="系統帳號" hint="帶入請假與班表">
          <Select value={draft.staffId ?? ''} onChange={(id) => setDraft((p) => ({ ...p, staffId: id || null }))}
            options={[{ value: '', label: '不連結' }, ...staff.map((s) => ({ value: s.id, label: `${s.name}（${UNIT_LABEL[s.group_id as Unit] ?? '管理'}）` }))]} />
        </Field>
      </div>

      <section className="space-y-3">
        <Heading>薪資</Heading>
        <Field label="薪制"><Select<PayType> value={d.payType} onChange={(payType) => set({ payType })} options={[{ value: 'monthly', label: '月薪' }, { value: 'hourly', label: '時薪' }]} /></Field>
        <div className="grid grid-cols-2 gap-3">
          {monthly ? (
            <Field label="本薪"><NumberInput value={d.baseSalary} step="1" onChange={(baseSalary) => set({ baseSalary })} /></Field>
          ) : (
            <>
              <Field label="平日時薪"><NumberInput value={d.weekdayRate} step="1" onChange={(weekdayRate) => set({ weekdayRate })} /></Field>
              <Field label="假日時薪"><NumberInput value={d.holidayRate} step="1" onChange={(holidayRate) => set({ holidayRate })} /></Field>
            </>
          )}
          <Field label="全勤獎金"><NumberInput value={d.fullAttendance} step="1" onChange={(fullAttendance) => set({ fullAttendance })} /></Field>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-medium text-brand-mocha">固定加給／津貼</span>
            <button onClick={() => set({ allowances: [...d.allowances, { name: '', amount: 0, inBase: true }] })} className="text-xs text-status-info flex items-center gap-0.5"><Plus size={13} />新增</button>
          </div>
          {d.allowances.map((a, i) => (
            <div key={i} className="grid grid-cols-[1fr_92px_64px_28px] gap-2 items-center mb-2">
              <TextInput value={a.name} placeholder="名稱" onChange={(name) => setAllowance(i, { name })} />
              <NumberInput value={a.amount} step="1" onChange={(amount) => setAllowance(i, { amount })} />
              <button onClick={() => setAllowance(i, { inBase: !a.inBase })}
                className={`h-11 rounded-input text-[11px] ${a.inBase ? 'bg-brand-mocha text-white' : 'border border-gray-200 text-brand-lotus'}`}>
                {a.inBase ? '算基數' : '不算'}
              </button>
              <button onClick={() => set({ allowances: d.allowances.filter((_, j) => j !== i) })} aria-label="刪除" className="text-brand-silver"><Trash2 size={15} /></button>
            </div>
          ))}
        </div>

        {monthly && (
          <Field label="國定／投票日出勤的日薪基數">
            <Select<HolidayDayBase> value={d.holidayDayBase} onChange={(holidayDayBase) => set({ holidayDayBase })}
              options={[{ value: 'base', label: '本薪' }, { value: 'base_full', label: '本薪＋全勤' }, { value: 'all', label: '本薪＋全勤＋加給' }]} />
          </Field>
        )}
      </section>

      <section className="space-y-3">
        <Heading aside={<span className="text-xs font-semibold text-brand-mocha">{year} 年分級表</span>}>勞健保・勞退（選級距，金額自動帶出）</Heading>
        {yearMissing && <p className="text-[11px] text-status-warning">還沒有 {Number(month.slice(0, 4)) - 1911} 年的版本，暫用 {year} 年。請到「費率與基本工資」新增。</p>}
        {next && <p className="text-[11px] text-brand-lotus">{rocYear(next.effective_from)} 年分級表自 {next.effective_from} 起換用（上方切換月份即可查看）。</p>}
        <div className="grid grid-cols-2 gap-3">
          {grade('勞保級距', 'laborGrade', rates.laborGrades, `自付 ${money(fee.laborEmployee)}／公司 ${money(fee.laborEmployer)}`)}
          {grade('健保級距', 'healthGrade', rates.healthGrades, `自付 ${money(fee.healthEmployee)}／公司 ${money(fee.healthEmployer)}`)}
          {grade('勞退級距', 'pensionGrade', rates.pensionGrades, `公司 ${money(fee.pensionEmployer)}`)}
          <Field label="健保眷屬人數"><NumberInput value={d.dependents} step="1" onChange={(dependents) => set({ dependents })} /></Field>
          <Field label="勞退自提 %" hint={fee.pensionSelf > 0 ? money(fee.pensionSelf) : undefined}><NumberInput value={d.pensionSelfPct} step="1" onChange={(v) => set({ pensionSelfPct: Math.min(v, 6) })} /></Field>
          <Field label="轉帳手續費"><NumberInput value={d.transferFee} step="1" onChange={(transferFee) => set({ transferFee })} /></Field>
        </div>
      </section>

      <section className="space-y-3">
        <Heading>任職與假別</Heading>
        <Field label="薪轉帳戶"><TextInput value={d.bankAccount} onChange={(bankAccount) => set({ bankAccount })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="到職日"><TextInput type="date" value={d.hireDate} onChange={(hireDate) => set({ hireDate })} /></Field>
          <Field label="離職日" hint="離職才填"><TextInput type="date" value={d.leaveDate} onChange={(leaveDate) => set({ leaveDate })} /></Field>
          <Field label="今年特休天數"><NumberInput value={d.annualLeaveDays} step="0.5" onChange={(annualLeaveDays) => set({ annualLeaveDays })} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="育嬰留停起日"><TextInput type="date" value={d.parentalStart ?? ''} onChange={(parentalStart) => set({ parentalStart })} /></Field>
          <Field label="育嬰留停迄日" hint="未復職免填"><TextInput type="date" value={d.parentalEnd ?? ''} onChange={(parentalEnd) => set({ parentalEnd })} /></Field>
        </div>
        {parentalInvalid && <p className="text-[11px] text-status-danger">請確認育嬰留停起迄日（要有起日，且迄日不可早於起日）</p>}
        <Field label="啟用系統前的累計（截至哪個月）"><TextInput type="month" value={carry.through} onChange={(through) => set({ leaveCarry: { ...carry, through } })} /></Field>
        <div className="grid grid-cols-3 gap-3">
          {([['annual', '特休'], ['personal', '事假'], ['sick', '病假']] as const).map(([key, label]) => (
            <Field key={key} label={`${label}累計`}><NumberInput value={carry[key]} step="0.25" onChange={(v) => set({ leaveCarry: { ...carry, [key]: v } })} /></Field>
          ))}
        </div>
      </section>
    </Sheet>
  )
}

const GRADE_LISTS: [GradeListKey, string][] = [
  ['laborGrades', '勞保分級表'], ['healthGrades', '健保分級表'], ['pensionGrades', '勞退分級表'],
]

const RATE_FIELDS: [NumericRateKey, string, number?][] = [
  ['minMonthlyWage', '最低月薪'], ['minHourlyWage', '最低時薪'],
  ['laborOrdinaryPct', '勞保普通事故 %'], ['laborEmploymentPct', '就業保險 %'],
  ['laborEmployeeShare', '勞保勞工負擔', 100], ['laborEmployerShare', '勞保公司負擔', 100],
  ['healthPct', '健保費率 %'], ['healthAvgDependents', '健保平均眷口數'],
  ['healthEmployeeShare', '健保勞工負擔', 100], ['healthEmployerShare', '健保公司負擔', 100],
  ['pensionEmployerPct', '勞退公司提繳 %'],
]

export function RatesSheet({ versions, onSave, onClose }: {
  versions: RateVersion[]
  onSave: (v: RateVersion) => Promise<boolean>
  onClose: () => void
}) {
  const [editing, setEditing] = useState<RateVersion | null>(null)
  const [isExisting, setExisting] = useState(false)
  const [busy, setBusy] = useState(false)
  const latest = versions[versions.length - 1]

  if (!editing) {
    return (
      <Sheet title="費率與分級表" subtitle="每年一套，薪資月份自動套用當時生效的版本" onClose={onClose}
        footer={<button onClick={() => { if (latest) { setExisting(false); setEditing({ effective_from: '', data: { ...latest.data }, note: '' }) } }} className="btn-primary !h-11">新增版本</button>}>
        {[...versions].reverse().map((v) => (
          <button key={v.effective_from} onClick={() => { setExisting(true); setEditing(v) }} className="w-full text-left rounded-card border border-gray-100 p-3 active:bg-surface-section">
            <p className="flex items-center gap-2 text-sm font-semibold text-brand-oak">
              {rocYear(v.effective_from)} 年
              <span className="font-normal text-xs text-brand-lotus">{v.effective_from} 起生效</span>
              {v === latest && <span className="ml-auto rounded-tag bg-brand-mocha px-2 py-0.5 text-[11px] font-normal text-white">最新</span>}
            </p>
            <p className="text-xs text-brand-mocha mt-0.5">勞保 {v.data.laborOrdinaryPct + v.data.laborEmploymentPct}%・健保 {v.data.healthPct}%・最低月薪 {money(v.data.minMonthlyWage)}・時薪 {v.data.minHourlyWage}</p>
            <p className="text-xs text-brand-mocha">分級表：{GRADE_LISTS.map(([key, label]) => `${label.slice(0, 2)} ${v.data[key]?.length ?? 0} 級`).join('・')}</p>
            {v.note && <p className="text-xs text-brand-lotus mt-0.5">{v.note}</p>}
          </button>
        ))}
      </Sheet>
    )
  }

  const valid = /^\d{4}-\d{2}-\d{2}$/.test(editing.effective_from)
  return (
    <Sheet title={valid ? `${rocYear(editing.effective_from)} 年費率與分級表` : '新增年度版本'} onClose={() => setEditing(null)}
      footer={<button disabled={!valid || busy} className="btn-primary !h-11 disabled:opacity-40"
        onClick={async () => {
          setBusy(true)
          const ok = await onSave(editing)
          setBusy(false)
          if (ok) setEditing(null)
        }}>{busy ? '儲存中…' : '儲存'}</button>}>
      <Field label="生效日（通常是某月 1 號）">
        <TextInput type="date" disabled={isExisting} value={editing.effective_from} onChange={(effective_from) => setEditing({ ...editing, effective_from })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        {RATE_FIELDS.map(([key, label, scale = 1]) => (
          <Field key={key} label={scale === 100 ? `${label} %` : label}>
            <NumberInput value={+(editing.data[key] * scale).toFixed(4)} onChange={(v) => setEditing({ ...editing, data: { ...editing.data, [key]: v / scale } })} />
          </Field>
        ))}
      </div>
      {GRADE_LISTS.map(([key, label]) => (
        <Field key={key} label={label} hint={`${editing.data[key]?.length ?? 0} 級`}>
          <textarea rows={3} defaultValue={editing.data[key]?.join('、') ?? ''}
            onChange={(e) => setEditing({ ...editing, data: { ...editing.data, [key]: parseGrades(e.target.value) } })}
            className="w-full rounded-input border border-gray-200 bg-surface-input p-3 text-sm font-num outline-none focus:border-brand-lotus" />
        </Field>
      ))}
      <Field label="備註"><TextInput value={editing.note ?? ''} onChange={(note) => setEditing({ ...editing, note })} /></Field>
    </Sheet>
  )
}
