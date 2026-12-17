/** 薪資頁共用的小元件 */
import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Sheet({ title, subtitle, onClose, footer, children }: {
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  footer?: ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-lg bg-white rounded-t-sheet h-[92dvh] flex flex-col">
        <div className="flex items-start justify-between gap-3 px-5 py-3 border-b border-gray-100">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-brand-oak">{title}</h2>
            {subtitle && <div className="text-xs text-brand-lotus mt-0.5">{subtitle}</div>}
          </div>
          <button onClick={onClose} aria-label="關閉" className="p-1.5 -mr-1.5 rounded-full active:bg-gray-100">
            <X size={20} className="text-brand-lotus" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-gray-100 flex gap-3 pb-[max(12px,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  )
}

const inputClass = 'w-full h-11 rounded-input px-3 text-base outline-none border border-gray-200 focus:border-brand-lotus bg-surface-input disabled:opacity-60'

export function NumberInput({ value, onChange, disabled, placeholder, onEnter, inputRef, step = 'any', list }: {
  value: number
  onChange: (n: number) => void
  disabled?: boolean
  placeholder?: string
  onEnter?: () => void
  inputRef?: React.Ref<HTMLInputElement>
  step?: string
  list?: string
}) {
  return (
    <input
      ref={inputRef}
      type="number"
      inputMode="decimal"
      min={0}
      step={step}
      list={list}
      value={value || ''}
      placeholder={placeholder ?? '0'}
      disabled={disabled}
      onFocus={(e) => e.target.select()}
      onChange={(e) => onChange(e.target.value === '' ? 0 : Math.max(0, Number(e.target.value)))}
      onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter() } }}
      className={`${inputClass} text-right font-num`}
    />
  )
}

export function TextInput({ value, onChange, disabled, placeholder, type = 'text' }: {
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  placeholder?: string
  type?: string
}) {
  return (
    <input type={type} value={value} placeholder={placeholder} disabled={disabled}
      onChange={(e) => onChange(e.target.value)} className={inputClass} />
  )
}

export function Select<T extends string>({ value, onChange, options, disabled }: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
  disabled?: boolean
}) {
  return (
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)} className={inputClass}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2 mb-1">
        <span className="text-xs font-medium text-brand-mocha">{label}</span>
        {hint && <span className="text-[11px] text-brand-lotus">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

export function Heading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-2">
      <h3 className="text-sm font-semibold text-brand-oak">{children}</h3>
      {aside}
    </div>
  )
}
