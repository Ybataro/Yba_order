import { useState, useEffect, useMemo } from 'react'
import { TopNav } from '@/components/TopNav'
import { SectionHeader } from '@/components/SectionHeader'
import { supabase } from '@/lib/supabase'
import { calcHours, getMonthDates, getAttendanceType } from '@/lib/schedule'
import type { ShiftType, Schedule } from '@/lib/schedule'
import { useStaffStore } from '@/stores/useStaffStore'
import { useStoreStore } from '@/stores/useStoreStore'
import { getSession, getRoleHomePath } from '@/lib/auth'
import { ChevronLeft, ChevronRight } from 'lucide-react'

interface StaffRow {
  id: string
  name: string
  group: string
  employment_type: string
  hourly_rate: number
  monthly_salary: number
  shifts: number
  hours: number
  estimated_pay: number
}

const EMPLOYMENT_LABELS: Record<string, string> = {
  full_time: '正職',
  part_time: '兼職',
  hourly: '工讀',
}

export default function ScheduleStats() {
  const today = new Date()
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth() + 1)
  const backPath = useMemo(() => getRoleHomePath(getSession()), [])
  // 薪資只有管理者（老闆、老闆娘）看得到；其他有排班權限者只看班數與工時
  const canViewPay = useMemo(() => getSession()?.role === 'admin', [])
  const [loading, setLoading] = useState(true)
  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [shiftTypes, setShiftTypes] = useState<ShiftType[]>([])
  const [staffExtra, setStaffExtra] = useState<Record<string, { employment_type: string; hourly_rate: number; monthly_salary: number }>>({})

  const { kitchenStaff, storeStaff, initialized: staffReady } = useStaffStore()
  const stores = useStoreStore((s) => s.items)

  // All staff flat
  const allStaff = useMemo(() => {
    const list: { id: string; name: string; group: string }[] = []
    kitchenStaff.forEach((s) => list.push({ id: s.id, name: s.name, group: '央廚' }))
    Object.entries(storeStaff).forEach(([storeId, members]) => {
      const name = stores.find((st) => st.id === storeId)?.name || storeId
      members.forEach((s) => list.push({ id: s.id, name: s.name, group: name }))
    })
    return list
  }, [kitchenStaff, storeStaff, stores])

  const allStaffIds = useMemo(() => allStaff.map((s) => s.id), [allStaff])

  const monthDates = useMemo(() => getMonthDates(year, month), [year, month])
  const startDate = monthDates[0]
  const endDate = monthDates[monthDates.length - 1]

  useEffect(() => {
    if (!staffReady || !supabase || allStaffIds.length === 0) { setLoading(false); return }

    const load = async () => {
      setLoading(true)
      const [schRes, stRes, staffRes, payRes] = await Promise.all([
        supabase!.from('schedules').select('*').in('staff_id', allStaffIds).gte('date', startDate).lte('date', endDate),
        supabase!.from('shift_types').select('*').eq('is_active', true),
        supabase!.from('staff').select('id, employment_type').in('id', allStaffIds),
        // 薪資在 staff_pay，資料庫只讓管理者讀；非管理者連查都不查
        canViewPay ? supabase!.from('staff_pay').select('staff_id, hourly_rate, monthly_salary').in('staff_id', allStaffIds) : null,
      ])
      setSchedules((schRes.data as Schedule[] | null) || [])
      setShiftTypes((stRes.data as ShiftType[] | null) || [])

      const pay = new Map((payRes?.data || []).map((p) => [p.staff_id as string, p]))
      const extra: Record<string, { employment_type: string; hourly_rate: number; monthly_salary: number }> = {}
      ;(staffRes.data || []).forEach((d: { id: string; employment_type: string }) => {
        extra[d.id] = {
          employment_type: d.employment_type || 'full_time',
          hourly_rate: Number(pay.get(d.id)?.hourly_rate) || 0,
          monthly_salary: Number(pay.get(d.id)?.monthly_salary) || 0,
        }
      })
      setStaffExtra(extra)
      setLoading(false)
    }
    load()
  }, [staffReady, allStaffIds, startDate, endDate, canViewPay])

  const shiftMap = useMemo(() => {
    const m: Record<string, ShiftType> = {}
    shiftTypes.forEach((st) => { m[st.id] = st })
    return m
  }, [shiftTypes])

  // Calculate stats
  const rows: StaffRow[] = useMemo(() => {
    return allStaff.map((staff) => {
      const ext = staffExtra[staff.id] || { employment_type: 'full_time', hourly_rate: 0, monthly_salary: 0 }
      const staffSchedules = schedules.filter((s) => s.staff_id === staff.id)
      let totalHours = 0
      let workShifts = 0
      staffSchedules.forEach((s) => {
        // 只計算 countsAsWork 的出勤類型
        const at = (s as Schedule & { attendance_type?: string }).attendance_type || 'work'
        const atDef = getAttendanceType(at)
        if (atDef && !atDef.countsAsWork) return // 假別不計工時

        workShifts++
        if (s.shift_type_id && shiftMap[s.shift_type_id]) {
          const st = shiftMap[s.shift_type_id]
          totalHours += calcHours(st.start_time, st.end_time)
        } else if (s.custom_start && s.custom_end) {
          totalHours += calcHours(s.custom_start, s.custom_end)
        }
      })
      // 正職用月薪，兼職/工讀用時薪計算
      const isFullTime = ext.employment_type === 'full_time'
      const estimatedPay = isFullTime ? ext.monthly_salary : Math.round(totalHours * ext.hourly_rate)
      return {
        id: staff.id,
        name: staff.name,
        group: staff.group,
        employment_type: ext.employment_type,
        hourly_rate: ext.hourly_rate,
        monthly_salary: ext.monthly_salary,
        shifts: workShifts,
        hours: Math.round(totalHours * 10) / 10,
        estimated_pay: estimatedPay,
      }
    }).filter((r) => r.shifts > 0)
  }, [allStaff, schedules, shiftMap, staffExtra])

  // Group by unit (央廚 / 各門店)
  const groupOrder = useMemo(() => {
    const order = ['央廚', ...stores.map((s) => s.name)]
    return order
  }, [stores])

  const grouped = useMemo(() => {
    const g: Record<string, StaffRow[]> = {}
    groupOrder.forEach((name) => { g[name] = [] })
    rows.forEach((r) => {
      if (!g[r.group]) g[r.group] = []
      g[r.group].push(r)
    })
    return g
  }, [rows, groupOrder])

  const prevMonth = () => {
    if (month === 1) { setYear(year - 1); setMonth(12) }
    else setMonth(month - 1)
  }

  const nextMonth = () => {
    if (month === 12) { setYear(year + 1); setMonth(1) }
    else setMonth(month + 1)
  }

  const totalShifts = rows.reduce((a, r) => a + r.shifts, 0)
  const totalHours = rows.reduce((a, r) => a + r.hours, 0)
  const totalPay = rows.reduce((a, r) => a + r.estimated_pay, 0)

  if (!supabase) {
    return (
      <div className="page-container">
        <TopNav title="工時統計" backTo={backPath} />
        <div className="flex items-center justify-center py-20 text-sm text-brand-lotus">需連接 Supabase</div>
      </div>
    )
  }

  return (
    <div className="page-container">
      <TopNav title="工時統計" backTo={backPath} />

      {/* Month picker */}
      <div className="flex items-center gap-2 px-4 py-2 bg-white border-b border-gray-100">
        <button onClick={prevMonth} className="p-1 rounded-lg active:bg-gray-100">
          <ChevronLeft size={18} className="text-brand-oak" />
        </button>
        <span className="flex-1 text-center text-sm font-medium text-brand-oak">
          {year} 年 {month} 月
        </span>
        <button onClick={nextMonth} className="p-1 rounded-lg active:bg-gray-100">
          <ChevronRight size={18} className="text-brand-oak" />
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-sm text-brand-lotus">載入中...</div>
      ) : rows.length === 0 ? (
        <div className="flex items-center justify-center py-20 text-sm text-brand-lotus">本月尚無排班資料</div>
      ) : (
        <>
          {groupOrder.map((groupName) => {
            const items = grouped[groupName] || []
            if (items.length === 0) return null
            const subtotalShifts = items.reduce((a, r) => a + r.shifts, 0)
            const subtotalHours = items.reduce((a, r) => a + r.hours, 0)
            const subtotalPay = items.reduce((a, r) => a + r.estimated_pay, 0)

            return (
              <div key={groupName}>
                <SectionHeader title={`${groupName} (${items.length} 人)`} icon="■" />
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[480px]">
                    <thead>
                      <tr className="bg-surface-section text-xs text-brand-mocha">
                        <th className="px-3 py-2 text-left font-medium">姓名</th>
                        <th className="px-2 py-2 text-center font-medium">職別</th>
                        <th className="px-2 py-2 text-right font-medium">班數</th>
                        <th className="px-2 py-2 text-right font-medium">工時</th>
                        {canViewPay && <th className="px-2 py-2 text-right font-medium">月薪/時薪</th>}
                        {canViewPay && <th className="px-3 py-2 text-right font-medium">估算薪資</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((r) => {
                        const isFullTime = r.employment_type === 'full_time'
                        return (
                          <tr key={r.id} className="border-t border-gray-50">
                            <td className="px-3 py-2.5 text-sm font-medium text-brand-oak">{r.name}</td>
                            <td className="px-2 py-2.5 text-xs text-center text-brand-lotus">{EMPLOYMENT_LABELS[r.employment_type] || r.employment_type}</td>
                            <td className="px-2 py-2.5 text-sm text-right text-brand-oak">{r.shifts}</td>
                            <td className="px-2 py-2.5 text-sm text-right text-brand-oak">{r.hours}h</td>
                            {canViewPay && (
                              <td className="px-2 py-2.5 text-xs text-right text-brand-mocha">
                                {isFullTime ? `月 $${r.monthly_salary.toLocaleString()}` : `時 $${r.hourly_rate}`}
                              </td>
                            )}
                            {canViewPay && <td className="px-3 py-2.5 text-sm text-right font-medium text-brand-oak">${r.estimated_pay.toLocaleString()}</td>}
                          </tr>
                        )
                      })}
                      {/* Subtotal */}
                      <tr className="border-t-2 border-gray-200 bg-gray-50">
                        <td colSpan={2} className="px-3 py-2 text-xs font-semibold text-brand-mocha">小計</td>
                        <td className="px-2 py-2 text-sm text-right font-semibold text-brand-oak">{subtotalShifts}</td>
                        <td className="px-2 py-2 text-sm text-right font-semibold text-brand-oak">{Math.round(subtotalHours * 10) / 10}h</td>
                        {canViewPay && <td className="px-2 py-2"></td>}
                        {canViewPay && <td className="px-3 py-2 text-sm text-right font-semibold text-brand-oak">${subtotalPay.toLocaleString()}</td>}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })}

          {/* Grand total */}
          <div className="mx-4 mt-4 mb-6 card !p-4">
            <h3 className="text-sm font-semibold text-brand-oak mb-2">全部合計</h3>
            <div className={`grid ${canViewPay ? 'grid-cols-3' : 'grid-cols-2'} gap-3 text-center`}>
              <div>
                <p className="text-lg font-bold text-brand-lotus">{totalShifts}</p>
                <p className="text-[11px] text-brand-mocha">總班數</p>
              </div>
              <div>
                <p className="text-lg font-bold text-brand-lotus">{Math.round(totalHours * 10) / 10}h</p>
                <p className="text-[11px] text-brand-mocha">總工時</p>
              </div>
              {canViewPay && (
                <div>
                  <p className="text-lg font-bold text-brand-lotus">${totalPay.toLocaleString()}</p>
                  <p className="text-[11px] text-brand-mocha">估算薪資</p>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
