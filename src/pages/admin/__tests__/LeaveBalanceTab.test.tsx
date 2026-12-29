import { render, screen, cleanup, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BalanceTab } from '../LeaveManagement'

const mock = vi.hoisted(() => ({ balanceStaffIds: [] as string[][] }))

// staff 表只有 b 標記離職（is_active=false）；leave_balances 回傳被查詢的人
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.eq = () => q
      q.in = (_col: string, ids: string[]) => { mock.balanceStaffIds.push(ids); return q }
      q.then = (resolve: (v: unknown) => void) => resolve({
        data: table === 'staff'
          ? [{ id: 'b' }]
          : mock.balanceStaffIds.at(-1)?.map((id) => ({ id: `bal-${id}`, staff_id: id, leave_type: 'annual_leave', year: new Date().getFullYear(), total_days: 10, used_days: 1 })) ?? [],
      })
      return q
    },
  },
}))

const staff = [
  { id: 'a', name: '在職甲', group: '央廚' },
  { id: 'b', name: '離職乙', group: '央廚' },
]

describe('假別餘額表', () => {
  afterEach(() => { cleanup(); mock.balanceStaffIds = [] })

  it('已離職（staff.is_active=false）不列入表格，也不去查他的餘額；在職者照常顯示', async () => {
    render(<BalanceTab allStaff={staff} />)
    await waitFor(() => expect(screen.getByText('在職甲')).toBeInTheDocument())
    expect(screen.queryByText('離職乙')).not.toBeInTheDocument()
    expect(mock.balanceStaffIds.at(-1)).toEqual(['a'])
  })
})
