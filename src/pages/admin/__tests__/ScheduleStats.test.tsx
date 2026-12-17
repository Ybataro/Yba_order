import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ScheduleStats from '../ScheduleStats'

const mock = vi.hoisted(() => ({
  role: 'admin' as 'admin' | 'kitchen' | 'store',
  staffColumns: [] as string[],
}))

vi.mock('@/lib/auth', () => ({
  getSession: () => ({ staffId: 'x', staffName: 'x', role: mock.role, allowedStores: [], loginAt: 0 }),
  getRoleHomePath: () => '/',
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const rows: Record<string, unknown[]> = {
        staff: [{ id: 'a', employment_type: 'full_time', hourly_rate: 0, monthly_salary: 43210 }],
        schedules: [{ id: 's1', staff_id: 'a', date: '2026-01-05', attendance_type: 'work' }],
        shift_types: [],
      }
      const query = {
        select: (columns: string) => {
          if (table === 'staff') mock.staffColumns.push(columns)
          return query
        },
        in: () => query,
        eq: () => query,
        gte: () => query,
        lte: () => query,
        then: (resolve: (v: unknown) => void) => resolve({ data: rows[table], error: null }),
      }
      return query
    },
  },
}))

const kitchenStaff = [{ id: 'a', name: '測試員工' }]
const storeStaff = {}
const stores: unknown[] = []
vi.mock('@/stores/useStaffStore', () => ({ useStaffStore: () => ({ kitchenStaff, storeStaff, initialized: true }) }))
vi.mock('@/stores/useStoreStore', () => ({ useStoreStore: (select: (s: unknown) => unknown) => select({ items: stores }) }))
vi.mock('@/components/TopNav', () => ({ TopNav: () => null }))

const renderPage = () => render(<MemoryRouter><ScheduleStats /></MemoryRouter>)

describe('工時統計的薪資可見性（薪資只有老闆、老闆娘能看）', () => {
  afterEach(() => {
    cleanup()
    mock.staffColumns.length = 0
  })

  it('管理者看得到月薪與估算薪資', async () => {
    mock.role = 'admin'
    renderPage()
    await screen.findByText('測試員工')
    expect(screen.getByText('月薪/時薪')).toBeTruthy()
    expect(document.body.textContent).toContain('43,210')
  })

  it.each(['kitchen', 'store'] as const)('%s 角色看得到工時，但看不到也不抓薪資', async (role) => {
    mock.role = role
    renderPage()
    await screen.findByText('測試員工')
    expect(screen.getByText('總工時')).toBeTruthy()
    expect(document.body.textContent).not.toContain('薪')
    expect(document.body.textContent).not.toContain('43,210')
    expect(mock.staffColumns).toEqual(['id, employment_type'])
  })
})
