/** 月份選擇：左右箭頭換上/下個月；點中間的月份展開年份＋12 個月的選單 */
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { shiftMonth } from '@/lib/payroll'

export default function MonthBar({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  const [open, setOpen] = useState(false)
  const [pickedYear, setPickedYear] = useState<number | null>(null)
  const [year, mon] = month.split('-').map(Number)
  const shownYear = pickedYear ?? year

  const arrow = 'h-11 w-11 shrink-0 flex items-center justify-center rounded-input border border-gray-200 bg-white text-brand-mocha active:bg-surface-section'
  const go = (next: string) => { setPickedYear(null); onChange(next) }
  const choose = (m: number) => {
    go(`${shownYear}-${String(m).padStart(2, '0')}`)
    setOpen(false)
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <button onClick={() => go(shiftMonth(month, -1))} aria-label="上個月" className={arrow}><ChevronLeft size={20} /></button>
        <button onClick={() => { setOpen((v) => !v); setPickedYear(null) }} aria-expanded={open} aria-label="選擇月份"
          className="flex-1 h-11 rounded-input border border-gray-200 bg-white text-base font-semibold text-brand-oak active:bg-surface-section">
          {year} 年 {mon} 月
        </button>
        <button onClick={() => go(shiftMonth(month, 1))} aria-label="下個月" className={arrow}><ChevronRight size={20} /></button>
      </div>

      {open && (
        <div className="mt-2 rounded-card bg-white p-3 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <button onClick={() => setPickedYear(shownYear - 1)} aria-label="前一年" className="p-2 text-brand-mocha"><ChevronLeft size={18} /></button>
            <span className="text-sm font-semibold text-brand-oak">{shownYear} 年</span>
            <button onClick={() => setPickedYear(shownYear + 1)} aria-label="後一年" className="p-2 text-brand-mocha"><ChevronRight size={18} /></button>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
              const current = shownYear === year && m === mon
              return (
                <button key={m} onClick={() => choose(m)} aria-pressed={current}
                  className={`h-10 rounded-btn text-sm ${current ? 'bg-brand-mocha font-semibold text-white' : 'bg-surface-section text-brand-mocha'}`}>
                  {m} 月
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
