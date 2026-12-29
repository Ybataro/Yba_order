/** 薪資管理（僅管理者＋薪資密碼） */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, FileSpreadsheet, Lock, LockOpen, Printer, Settings2, TrendingUp, Users } from 'lucide-react'
import { TopNav } from '@/components/TopNav'
import { useToast } from '@/components/Toast'
import { supabase } from '@/lib/supabase'
import {
  money, ratesFor, unitTotals, UNIT_LABEL, UNITS,
  type MonthInput, type PayProfile, type RateVersion,
} from '@/lib/payroll'
import {
  buildRows, deleteProfile, exportPayroll, loadPayroll, lockMonthAndSyncExpenses, newProfile, previewExpenses, saveInputs, saveProfile, saveRates,
  unlockMonth, writeExpenses, type ExpenseChange, type PayrollData,
} from './data'
import BatchSheet from './BatchSheet'
import BonusSheet from './BonusSheet'
import CostReport from './CostReport'
import EntrySheet from './EntrySheet'
import MonthBar from './MonthBar'
import Payslips from './Payslips'
import Roster from './Roster'
import { ProfileSheet, RatesSheet } from './SettingsSheets'
import { Sheet } from './ui'

interface Status { admin: boolean; has_password: boolean; unlocked: boolean }

type Panel =
  | { type: 'batch' } | { type: 'slips' } | { type: 'rates' } | { type: 'lock' } | { type: 'bonus' } | { type: 'roster' } | { type: 'cost' }
  | { type: 'expenses'; changes: ExpenseChange[] }
  | { type: 'profile'; profile: PayProfile; isNew: boolean }

const UNLOCK_ERRORS: Record<string, string> = {
  wrong: '密碼錯誤',
  short: '密碼至少 6 碼',
  session: '登入已過期，請登出後重新登入',
  locked_out: '請先解鎖才能修改密碼',
}

/** 預設帶上個月（發薪都是發上個月） */
function previousMonth() {
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

async function fetchStatus(): Promise<Status> {
  const { data, error } = await supabase!.rpc('payroll_status')
  if (error) throw new Error(error.message)
  return data as Status
}

function Gate({ hasPassword, onUnlocked }: { hasPassword: boolean; onUnlocked: () => void }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!hasPassword && password !== again) return setError('兩次輸入不一樣')
    setBusy(true)
    const { data, error: rpcError } = hasPassword
      ? await supabase!.rpc('payroll_unlock', { p_password: password })
      : await supabase!.rpc('payroll_set_password', { p_new: password })
    setBusy(false)
    if (rpcError) return setError('連線失敗，請再試一次')
    const result = data as { ok: boolean; reason?: string; locked_minutes?: number }
    if (result.ok) return onUnlocked()
    setPassword('')
    setError(result.reason === 'locked' ? `錯誤太多次，請 ${result.locked_minutes} 分鐘後再試` : UNLOCK_ERRORS[result.reason ?? ''] ?? '失敗')
  }

  const field = 'w-full h-12 rounded-input border border-gray-200 bg-surface-input px-4 text-base outline-none focus:border-brand-lotus'
  return (
    <form onSubmit={submit} className="mx-auto max-w-xs px-6 pt-16 space-y-3 text-center">
      <Lock size={32} className="mx-auto text-brand-lotus" />
      <h2 className="text-base font-semibold text-brand-oak">{hasPassword ? '輸入薪資密碼' : '第一次使用，請設定薪資密碼'}</h2>
      {!hasPassword && <p className="text-xs text-brand-lotus">至少 6 碼，請和登入 PIN 不同。每位管理者各自設定。</p>}
      <input type="password" autoFocus autoComplete={hasPassword ? 'current-password' : 'new-password'} value={password}
        onChange={(e) => { setPassword(e.target.value); setError('') }} placeholder="薪資密碼" className={field} />
      {!hasPassword && (
        <input type="password" autoComplete="new-password" value={again} onChange={(e) => { setAgain(e.target.value); setError('') }} placeholder="再輸入一次" className={field} />
      )}
      {error && <p className="text-sm text-status-danger">{error}</p>}
      <button type="submit" disabled={busy || !password} className="btn-primary disabled:opacity-40">{busy ? '確認中…' : hasPassword ? '解鎖' : '設定並進入'}</button>
    </form>
  )
}

export default function Payroll() {
  const { showToast } = useToast()
  const [status, setStatus] = useState<Status | null>(null)
  const [expired, setExpired] = useState(false)
  const [month, setMonth] = useState(previousMonth)
  const [data, setData] = useState<PayrollData | null>(null)
  const [version, setVersion] = useState(0)
  const [failed, setFailed] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmUnlock, setConfirmUnlock] = useState(false)
  const unlocked = !!status?.unlocked

  useEffect(() => {
    fetchStatus().then(setStatus).catch((e: Error) => setFailed(e.message))
  }, [])

  useEffect(() => {
    if (!unlocked) return
    let alive = true
    loadPayroll(month)
      .then((next) => { if (alive) { setData(next); setFailed('') } })
      .catch((e: Error) => { if (alive) setFailed(e.message) })
    return () => { alive = false }
  }, [unlocked, month, version])

  const monthRates = data ? ratesFor(data.rates as RateVersion[], month) : null
  // 整月都已鎖定（含匯入的歷史月份）不需要當月費率；設定視窗的試算預覽改用最早一版
  const savedMonths = data ? Object.values(data.months) : []
  const allLocked = savedMonths.length > 0 && savedMonths.every((m) => m.locked_at)
  const rates = monthRates ?? (allLocked ? (data!.rates as RateVersion[])[0]?.data ?? null : null)
  const rows = useMemo(() => (data && rates ? buildRows(data, month, rates) : []), [data, rates, month])
  const totals = unitTotals(rows.map((r) => ({ unit: r.profile.unit, slip: r.slip })))
  const monthLocked = rows.length > 0 && rows.every((r) => r.locked)
  const imported = rows.length > 0 && rows.every((r) => r.slip.imported)
  const checked = rows.filter((r) => r.saved).length
  const flagged = rows.filter((r) => r.slip.warnings.length > 0)

  /** 寫入失敗的統一處理；解鎖過期時跳出密碼框，畫面上的輸入保留 */
  const attempt = useCallback(async (action: () => Promise<void>, done?: string) => {
    setBusy(true)
    try {
      const current = await fetchStatus()
      if (!current.unlocked) {
        setExpired(true)
        return false
      }
      await action()
      if (done) showToast(done)
      return true
    } catch (e) {
      showToast(`失敗：${(e as Error).message}`, 'error')
      return false
    } finally {
      setBusy(false)
    }
  }, [showToast])

  const reload = () => setVersion((v) => v + 1)

  const save = async (items: { profileId: string; input: MonthInput }[]) => {
    const ok = await attempt(() => saveInputs(month, items))
    if (ok) {
      setData((prev) => prev && {
        ...prev,
        months: {
          ...prev.months,
          ...Object.fromEntries(items.map((i) => [i.profileId, { profile_id: i.profileId, input: i.input, slip: null, locked_at: null }])),
        },
      })
    }
    return ok
  }

  const openExpenses = () => attempt(async () => {
    setPanel({ type: 'expenses', changes: await previewExpenses(month, rows) })
  })

  const lockNow = () => attempt(async () => {
    const syncError = await lockMonthAndSyncExpenses(month, rows)
    setPanel(null)
    reload()
    if (syncError) showToast(`本月已鎖定，但同步盈餘統計失敗：${syncError}。請按「盈餘統計」重試`, 'error')
    else showToast('本月薪資已鎖定，人事成本已同步到盈餘統計')
  })

  const lockScreen = async () => {
    await supabase!.rpc('payroll_lock')
    setData(null)
    setStatus((s) => s && { ...s, unlocked: false })
  }

  const header = (
    <TopNav title="薪資管理" backTo="/admin" rightAction={unlocked && (
      <button onClick={lockScreen} className="flex items-center gap-1 text-xs text-white py-1"><Lock size={14} />上鎖</button>
    )} />
  )

  if (!status || !unlocked) {
    return (
      <div className="page-container">
        {header}
        {failed && <p className="px-6 pt-10 text-center text-sm text-status-danger">讀取失敗：{failed}</p>}
        {status && !status.admin && <p className="px-6 pt-10 text-center text-sm text-brand-oak">登入已過期，請回後台登出後重新登入。</p>}
        {status?.admin && <Gate hasPassword={status.has_password} onUnlocked={() => setStatus({ ...status, has_password: true, unlocked: true })} />}
      </div>
    )
  }

  const action = 'flex flex-col items-center gap-1 rounded-card bg-white py-3 text-xs font-medium text-brand-oak shadow-sm active:bg-surface-section disabled:opacity-40'

  return (
    <div className="page-container">
      {header}
      <div className="px-4 py-3 space-y-3">
        <div className="flex flex-wrap justify-between gap-x-2 px-1 text-xs text-status-info [&>button]:py-1 [&>button:disabled]:opacity-40">
          <button disabled={!data || !rates} onClick={() => data && setPanel({ type: 'profile', profile: newProfile(Math.max(0, ...data.profiles.map((p) => p.sortOrder)) + 1), isNew: true })}>＋ 新增人員</button>
          <button disabled={!data} onClick={() => setPanel({ type: 'rates' })}>費率與分級表</button>
          <button disabled={!data} onClick={() => setPanel({ type: 'bonus' })}>年終獎金</button>
          <button disabled={!data} onClick={() => setPanel({ type: 'roster' })}>人員總表</button>
          <button disabled={!data} onClick={() => setPanel({ type: 'cost' })}>人事成本</button>
        </div>

        <MonthBar month={month} onChange={(next) => { if (next !== month) { setData(null); setConfirmUnlock(false); setMonth(next) } }} />

        {failed && <p className="rounded-card bg-status-danger/10 px-4 py-3 text-sm text-status-danger">讀取失敗：{failed}</p>}
        {!data && !failed && <p className="py-10 text-center text-sm text-brand-lotus">讀取中…</p>}
        {data && !rates && <p className="py-10 text-center text-sm text-brand-oak">這個月份沒有適用的費率版本，系統從 2026 年開始。</p>}

        {data && rates && (
          <>
            <div className="card">
              <div className="flex items-end justify-between">
                <div>
                  <p className="text-xs text-brand-lotus">實領合計・{rows.length} 人</p>
                  <p className="text-2xl font-bold font-num tabular-nums text-brand-oak">${money(rows.reduce((s, r) => s + r.slip.net, 0))}</p>
                </div>
                <p className={`text-xs ${monthLocked ? 'text-status-success font-semibold' : 'text-brand-mocha'}`}>
                  {monthLocked ? '✓ 已鎖定' : `已核對 ${checked}／${rows.length}`}
                </p>
              </div>
              <table className="w-full mt-2 text-xs text-brand-mocha tabular-nums">
                <thead><tr className="text-brand-lotus"><th className="text-left font-normal">單位</th><th className="text-right font-normal">應付</th><th className="text-right font-normal">實領</th><th className="text-right font-normal">公司負擔</th></tr></thead>
                <tbody>
                  {UNITS.filter((u) => totals[u].people > 0).map((u) => (
                    <tr key={u}><td className="py-0.5">{UNIT_LABEL[u]} {totals[u].people} 人</td><td className="text-right">{money(totals[u].gross)}</td><td className="text-right">{money(totals[u].net)}</td><td className="text-right">{money(totals[u].employer)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <button className={action} disabled={rows.every((r) => r.locked)} onClick={() => setPanel({ type: 'batch' })}><Users size={20} />批次加入</button>
              <button className={action} disabled={rows.length === 0} onClick={() => setPanel({ type: 'slips' })}><Printer size={20} />薪資條</button>
              <button className={action} disabled={rows.length === 0} onClick={() => exportPayroll(month, rows)}><FileSpreadsheet size={20} />匯出</button>
              <button className={action} disabled={rows.length === 0 || busy || imported} onClick={openExpenses}><TrendingUp size={20} />盈餘統計</button>
            </div>

            {UNITS.map((unit) => {
              const members = rows.filter((r) => r.profile.unit === unit)
              if (members.length === 0) return null
              return (
                <section key={unit}>
                  <h2 className="px-1 mb-1.5 text-xs font-semibold text-brand-mocha">{UNIT_LABEL[unit]}</h2>
                  <div className="rounded-card bg-white shadow-sm divide-y divide-gray-100">
                    {members.map((r) => (
                      <div key={r.profile.id} className="flex items-center">
                        <button onClick={() => setEditing(rows.indexOf(r))} className="flex-1 min-w-0 flex items-center gap-2 pl-3 py-3 text-left active:bg-surface-section">
                          <span className={`w-5 h-5 shrink-0 rounded-full flex items-center justify-center ${r.saved ? 'bg-status-success text-white' : 'border border-gray-200'}`}>
                            {r.saved && <Check size={12} strokeWidth={3} />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold text-brand-oak">{r.profile.fullName}</span>
                            <span className="block text-[11px] text-brand-lotus truncate">
                              {r.profile.data.payType === 'hourly' ? '時薪' : '月薪'}{r.profile.data.title && `・${r.profile.data.title}`}
                              {r.system && r.system.pending > 0 && '・有未核准假單'}
                            </span>
                          </span>
                          {r.slip.warnings.length > 0 && <AlertTriangle size={14} className="shrink-0 text-status-warning" />}
                          {r.slip.gross === 0
                            ? <span className="text-xs text-brand-lotus">{r.slip.onParentalLeave ? '育嬰留停' : '待輸入'}</span>
                            : <span className="font-num tabular-nums text-base font-semibold text-brand-oak">{money(r.slip.net)}</span>}
                        </button>
                        <button onClick={() => setPanel({ type: 'profile', profile: r.profile, isNew: false })} aria-label={`${r.profile.fullName} 薪資設定`} className="p-3 text-brand-silver active:text-brand-oak">
                          <Settings2 size={17} />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )
            })}

            {imported ? (
              <p className="py-2 text-center text-xs text-brand-lotus">歷史資料（自 Excel 薪資總表匯入），僅供查看與列印。公司負擔只含 Excel 有記載的項目，2024 年與部分 2025 年沒有勞保、健保的公司負擔。</p>
            ) : monthLocked ? (
              <button
                onClick={() => {
                  if (!confirmUnlock) return setConfirmUnlock(true)
                  setConfirmUnlock(false)
                  attempt(async () => { await unlockMonth(month); reload() }, '已解鎖，可以修改')
                }}
                disabled={busy} className="btn-secondary flex items-center justify-center gap-2">
                <LockOpen size={17} />{confirmUnlock ? '再按一次解鎖（會依現在設定重算）' : '解鎖修改'}
              </button>
            ) : (
              <button onClick={() => setPanel({ type: 'lock' })} disabled={rows.length === 0} className="btn-primary flex items-center justify-center gap-2 disabled:opacity-40">
                <Lock size={17} />確認本月薪資
              </button>
            )}
          </>
        )}
      </div>

      {data && rates && editing !== null && rows[editing] && (
        <EntrySheet key={`${month}-${rows[editing].profile.id}`} row={rows[editing]} month={month} rates={rates}
          position={editing} total={rows.length}
          onSave={(profileId, input) => save([{ profileId, input }])}
          onStep={(delta) => setEditing(editing + delta)}
          onClose={() => setEditing(null)} />
      )}

      {panel?.type === 'batch' && <BatchSheet rows={rows} month={month} onApply={save} onClose={() => setPanel(null)} />}

      {panel?.type === 'bonus' && data && <BonusSheet profiles={data.profiles} rows={rows} month={month} onApply={save} attempt={attempt} busy={busy} onClose={() => setPanel(null)} />}

      {panel?.type === 'roster' && data && <Roster profiles={data.profiles} onClose={() => setPanel(null)} />}

      {panel?.type === 'cost' && data && <CostReport profiles={data.profiles} onClose={() => setPanel(null)} />}

      {panel?.type === 'slips' && <Payslips rows={rows} month={month} onClose={() => setPanel(null)} />}

      {panel?.type === 'profile' && data && rates && (
        <ProfileSheet profile={panel.profile} isNew={panel.isNew} rates={rates} versions={data.rates as RateVersion[]} month={month} staff={data.staff}
          onSave={(p) => attempt(async () => { await saveProfile(p); reload() }, '已儲存')}
          onDelete={(id) => attempt(async () => {
            try {
              await deleteProfile(id)
            } catch (e) {
              throw (e as Error).message.includes('foreign key') ? new Error('已有薪資紀錄，不能刪除，請改填離職日') : e
            }
            reload()
          }, '已刪除')}
          onClose={() => setPanel(null)} />
      )}

      {panel?.type === 'rates' && data && (
        <RatesSheet versions={data.rates} onSave={(v) => attempt(async () => { await saveRates(v); reload() }, '費率已儲存')} onClose={() => setPanel(null)} />
      )}

      {panel?.type === 'lock' && (
        <Sheet title="確認本月薪資" subtitle="鎖定後金額固定，之後改薪資設定或費率不會影響這個月" onClose={() => setPanel(null)}
          footer={<button onClick={lockNow} disabled={busy} className="btn-primary !h-11">{busy ? '鎖定中…' : `鎖定 ${rows.length} 人`}</button>}>
          {checked < rows.length && <p className="text-sm text-status-warning">還有 {rows.length - checked} 人沒有按過「儲存」。</p>}
          {flagged.length === 0 ? <p className="text-sm text-brand-oak">沒有需要注意的項目。</p> : (
            <ul className="space-y-2">
              {flagged.map((r) => (
                <li key={r.profile.id} className="rounded-input bg-status-warning/10 px-3 py-2">
                  <p className="text-sm font-semibold text-brand-oak">{r.profile.fullName}</p>
                  {r.slip.warnings.map((w) => <p key={w} className="text-xs text-brand-mocha">{w}</p>)}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-brand-lotus">鎖定時會一併把本月人事成本、勞健保費用寫入盈餘統計（覆蓋原本的數字）。</p>
        </Sheet>
      )}

      {panel?.type === 'expenses' && (
        <Sheet title="寫入盈餘統計" subtitle={`${month}・確認後覆蓋原本的數字`} onClose={() => setPanel(null)}
          footer={<button disabled={busy} className="btn-primary !h-11"
            onClick={() => attempt(async () => { await writeExpenses(month, panel.changes); setPanel(null) }, '已寫入盈餘統計')}>
            {busy ? '寫入中…' : '確認寫入'}
          </button>}>
          <table className="w-full text-sm tabular-nums text-brand-oak">
            <thead><tr className="text-xs text-brand-lotus"><th className="text-left font-normal pb-1">項目</th><th className="text-right font-normal">原本</th><th className="text-right font-normal">寫入</th></tr></thead>
            <tbody>
              {panel.changes.map((c) => (
                <tr key={c.categoryId} className="border-t border-gray-100">
                  <td className="py-2">{UNIT_LABEL[c.unit]}・{c.label}</td>
                  <td className="text-right text-brand-lotus">{c.before === null ? '—' : money(c.before)}</td>
                  <td className={`text-right font-semibold ${c.before !== null && c.before !== c.after ? 'text-status-danger' : ''}`}>{money(c.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-brand-lotus">
            人事成本＝應付合計；勞健保費用＝公司負擔（勞保＋健保＋勞退）。
            {totals.kitchen.employer > 0 && `央廚目前沒有勞健保費用的欄位，公司負擔 ${money(totals.kitchen.employer)} 不會寫入。`}
          </p>
        </Sheet>
      )}

      {expired && (
        <div className="fixed inset-0 z-[80] bg-surface-page">
          <Gate hasPassword onUnlocked={() => { setExpired(false); showToast('已解鎖，請再按一次') }} />
        </div>
      )}
    </div>
  )
}
