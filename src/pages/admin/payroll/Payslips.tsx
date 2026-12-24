/** 薪資條：A4 直式一張 3 條（每條 210×99mm，免摺入信封），沿虛線裁開 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { EXTRA_LEAVE_TYPES, PAID_LEAVE_TYPES, UNIT_LABEL, money } from '@/lib/payroll'
import { getLeaveTypeName } from '@/lib/leave'
import type { PayRow } from './data'

const CSS = `
.payslip-root { position: fixed; inset: 0; z-index: 70; overflow: auto; background: #e9e5e1; }
.payslip-page { width: 210mm; background: #fff; margin: 0 auto 12px; color: #1f1c1a; }
.payslip { box-sizing: border-box; width: 210mm; height: 98.8mm; padding: 6mm 9mm; overflow: hidden;
  display: flex; flex-direction: column; font-size: 9pt; line-height: 1.35; font-variant-numeric: tabular-nums; }
.payslip + .payslip { border-top: 1px dashed #999; }
.payslip table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.payslip th { text-align: left; font-weight: 600; border-bottom: 1px solid #555; padding: 0.6mm 1.5mm; }
.payslip td { padding: 0.45mm 1.5mm; border-bottom: 0.5px solid #e2e2e2; white-space: nowrap; overflow: hidden; }
.payslip .num { text-align: right; }
@media print {
  @page { size: A4 portrait; margin: 0; }
  #root { display: none !important; }
  .payslip-root { position: static !important; overflow: visible !important; background: #fff !important; }
  .payslip-toolbar { display: none !important; }
  .payslip-sheets { zoom: 1 !important; padding: 0 !important; }
  .payslip-page { margin: 0 !important; break-after: page; }
  .payslip-page:last-child { break-after: auto; }
}
`

function seniority(hireDate: string, month: string) {
  if (!hireDate) return ''
  const [hy, hm] = hireDate.split('-').map(Number)
  const [y, m] = month.split('-').map(Number)
  const months = (y - hy) * 12 + (m - hm)
  if (months < 0) return ''
  return `年資 ${Math.floor(months / 12)} 年 ${months % 12} 個月`
}

function Slip({ row, month }: { row: PayRow; month: string }) {
  const { profile, slip, input, yearToDate } = row
  const d = profile.data
  const overtime = input.days.reduce((sum, x) => sum + (x.kind === 'holiday' ? 0 : x.hours), input.otLumpHours)
  const late = input.days.reduce((sum, x) => sum + x.lateMin, 0)
  const lines = Math.max(slip.earnings.length, slip.deductions.length)
  const attendance = [
    overtime > 0 && `加班 ${overtime} 時`,
    late > 0 && `遲到 ${late} 分`,
    input.personalDays > 0 && `事假 ${input.personalDays} 天`,
    input.sickDays > 0 && `病假 ${input.sickDays} 天`,
    input.annualDays > 0 && `特休 ${input.annualDays} 天`,
    input.menstrualDays > 0 && `生理假 ${input.menstrualDays} 天`,
    input.familyDays > 0 && `家庭照顧假 ${input.familyDays} 天`,
    ...PAID_LEAVE_TYPES.map((t) => (input.paidLeaves?.[t] ?? 0) > 0 && `${getLeaveTypeName(t)} ${input.paidLeaves[t]} 天`),
  ].filter(Boolean).join('、')

  return (
    <div className="payslip">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '1.5mm' }}>
        <div>
          <span style={{ fontSize: '13pt', fontWeight: 700 }}>{profile.fullName}</span>
          <span style={{ marginLeft: '3mm' }}>{UNIT_LABEL[profile.unit]}{d.title && `・${d.title}`}</span>
        </div>
        <div style={{ fontWeight: 600 }}>阿爸的芋圓{'\u3000'}{Number(month.slice(0, 4)) - 1911} 年 {Number(month.slice(5, 7))} 月薪資條</div>
      </div>

      <table>
        <colgroup><col style={{ width: '33%' }} /><col style={{ width: '17%' }} /><col style={{ width: '33%' }} /><col style={{ width: '17%' }} /></colgroup>
        <thead><tr><th>應付項目</th><th className="num">金額</th><th>應扣項目</th><th className="num">金額</th></tr></thead>
        <tbody>
          {Array.from({ length: lines }, (_, i) => {
            const e = slip.earnings[i]
            const x = slip.deductions[i]
            return (
              <tr key={i}>
                <td>{e?.label}{e?.detail && <span style={{ color: '#777', fontSize: '7.5pt' }}>{'\u3000'}{e.detail}</span>}</td>
                <td className="num">{e && money(e.amount)}</td>
                <td>{x?.label}{x?.detail && <span style={{ color: '#777', fontSize: '7.5pt' }}>{'\u3000'}{x.detail}</span>}</td>
                <td className="num">{x && money(x.amount)}</td>
              </tr>
            )
          })}
          <tr style={{ fontWeight: 600 }}>
            <td>應付合計</td><td className="num">{money(slip.gross)}</td>
            <td>應扣合計</td><td className="num">{money(slip.totalDeductions)}</td>
          </tr>
        </tbody>
      </table>

      <div style={{ marginTop: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '4mm' }}>
          <div style={{ fontSize: '7.5pt', color: '#444' }}>
            {/* 歷史匯入的薪資單沒有出勤與請假明細，不印「無請假」這種不實的資訊 */}
            {!slip.imported && <div>本月：{attendance || '無請假、無遲到'}</div>}
            {!slip.imported && <div>
              年度累計：特休 {yearToDate.annual}{d.annualLeaveDays > 0 && `／${d.annualLeaveDays}`} 天、事假 {yearToDate.personal} 天、病假 {yearToDate.sick} 天
              {EXTRA_LEAVE_TYPES.filter((t) => yearToDate.others[t] > 0).map((t) => `、${getLeaveTypeName(t)} ${yearToDate.others[t]} 天`)}
              {d.hireDate && `\u3000${seniority(d.hireDate, month)}`}
            </div>}
            {slip.insured > 0 && <div>投保薪資 {money(slip.insured)}{'\u3000'}公司負擔：勞保 {money(slip.employer.labor)}、健保 {money(slip.employer.health)}、勞退 {money(slip.employer.pension)}</div>}
            {d.bankAccount && <div>薪轉帳戶 {d.bankAccount}</div>}
          </div>
          <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
            <div style={{ fontSize: '8pt' }}>實領薪資</div>
            <div style={{ fontSize: '18pt', fontWeight: 700 }}>${money(slip.net)}</div>
          </div>
        </div>
        <div style={{ fontSize: '7pt', color: '#888', borderTop: '0.5px solid #ccc', marginTop: '1mm', paddingTop: '0.8mm' }}>
          薪資保密：對薪資條（含假別）的計算方式有疑慮，請直接私問老闆娘。
        </div>
      </div>
    </div>
  )
}

export default function Payslips({ rows: allRows, month, onClose }: { rows: PayRow[]; month: string; onClose: () => void }) {
  // 整月育嬰留停且沒有任何金額的人不印
  const rows = allRows.filter((r) => !(r.slip.onParentalLeave && r.slip.gross === 0 && r.slip.net === 0))
  const [only, setOnly] = useState('')
  const shown = only ? rows.filter((r) => r.profile.id === only) : rows
  const pages = Array.from({ length: Math.ceil(shown.length / 3) }, (_, i) => shown.slice(i * 3, i * 3 + 3))
  const zoom = Math.min(1, (window.innerWidth - 16) / 794)

  return createPortal(
    <div className="payslip-root">
      <style>{CSS}</style>
      <div className="payslip-toolbar sticky top-0 z-10 flex items-center gap-2 bg-white px-3 py-2 shadow-sm">
        <button onClick={onClose} aria-label="關閉" className="p-2"><X size={20} className="text-brand-lotus" /></button>
        <select value={only} onChange={(e) => setOnly(e.target.value)} className="h-10 flex-1 min-w-0 rounded-input border border-gray-200 bg-white px-2 text-sm">
          <option value="">全部 {rows.length} 人（{Math.ceil(rows.length / 3)} 張 A4）</option>
          {rows.map((r) => <option key={r.profile.id} value={r.profile.id}>{r.profile.fullName}</option>)}
        </select>
        <button onClick={() => window.print()} className="h-10 px-4 rounded-btn bg-brand-mocha text-white text-sm font-semibold flex items-center gap-1.5">
          <Printer size={16} />列印
        </button>
      </div>
      <div className="payslip-sheets py-3" style={{ zoom }}>
        {pages.map((page, i) => (
          <div key={i} className="payslip-page">
            {page.map((row) => <Slip key={row.profile.id} row={row} month={month} />)}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}
