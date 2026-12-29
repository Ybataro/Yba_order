import { beforeEach, describe, expect, it, vi } from 'vitest'
import { lockMonthAndSyncExpenses, type PayRow } from '../data'

const mock = vi.hoisted(() => ({
  upserts: [] as { table: string; rows: Record<string, unknown>[] }[],
  failTable: '' as string,
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.eq = () => q
      q.upsert = (rows: Record<string, unknown>[]) => { mock.upserts.push({ table, rows }); return q }
      q.then = (resolve: (v: unknown) => void) => resolve({
        data: [],
        error: table === mock.failTable ? { message: '連線中斷' } : null,
      })
      return q
    },
  },
}))

const row = (unit: string, gross: number, employer: number) =>
  ({ profile: { id: `p-${unit}-${gross}`, unit }, input: {}, slip: { gross, net: gross - 100, employer: { total: employer } } }) as unknown as PayRow

const rows = [row('kitchen', 100000, 15000), row('lehua', 200000, 30000), row('lehua', 50000, 6000), row('xingnan', 80000, 12000), row('nanya', 1, 1)]

describe('鎖定本月薪資時同步盈餘統計', () => {
  beforeEach(() => { mock.upserts = []; mock.failTable = '' })

  it('先鎖定，再把各單位人事成本（應付合計）與勞健保費用（公司負擔）寫進同月份；南雅店已結束、沒有欄位', async () => {
    expect(await lockMonthAndSyncExpenses('2026-11', rows)).toBeNull()
    expect(mock.upserts.map((u) => u.table)).toEqual(['payroll_months', 'monthly_expenses'])
    const written = mock.upserts[1].rows.map((r) => `${r.store_id}/${r.category_id}/${r.year_month}=${r.amount}`)
    expect(written).toEqual([
      'kitchen/k_labor/2026-11=100000', 'kitchen/k_insurance/2026-11=15000',
      'lehua/s_labor/2026-11=250000', 'lehua/s_insurance/2026-11=36000',
      'xingnan/x_labor/2026-11=80000', 'xingnan/x_insurance/2026-11=12000',
    ])
  })

  it('盈餘統計寫入失敗：薪資仍已鎖定，並回傳原因讓畫面提示重試', async () => {
    mock.failTable = 'monthly_expenses'
    expect(await lockMonthAndSyncExpenses('2026-11', rows)).toBe('連線中斷')
    expect(mock.upserts[0].table).toBe('payroll_months')
  })

  it('鎖定本身失敗：直接丟出錯誤，不去動盈餘統計', async () => {
    mock.failTable = 'payroll_months'
    await expect(lockMonthAndSyncExpenses('2026-11', rows)).rejects.toThrow('連線中斷')
    expect(mock.upserts.map((u) => u.table)).toEqual(['payroll_months'])
  })
})
