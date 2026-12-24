import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AuthGuard from '../AuthGuard'
import type { AuthSession } from '@/lib/auth'

const mock = vi.hoisted(() => ({ loginAs: null as unknown }))

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: () => Promise.resolve({ data: null, error: null }) } }))
// 登入畫面換成一顆按鈕：按下去等於 PIN 驗證成功，回傳設定好的身分
vi.mock('@/pages/PinEntry', () => ({
  default: ({ onSuccess }: { onSuccess: (s: AuthSession) => void }) => (
    <button onClick={() => onSuccess(mock.loginAs as AuthSession)}>登入</button>
  ),
}))

const session = (role: AuthSession['role'], allowedStores: string[] = []): AuthSession =>
  ({ staffId: 'x', staffName: 'x', role, allowedStores, loginAt: Date.now(), token: 't' })

function loginAt(state: object | undefined, as: AuthSession) {
  mock.loginAs = as
  render(
    <MemoryRouter initialEntries={[{ pathname: '/store/lehua', state }]}>
      <Routes>
        <Route element={<AuthGuard requiredRole="store" />}>
          <Route path="/store/:storeId" element={<p>門店頁</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByText('登入'))
}

describe('登入成功後的去向（直接輸入網址會落在 /store/lehua 的登入畫面）', () => {
  let target: string
  beforeEach(() => {
    sessionStorage.setItem('yba_has_pins', 'true')
    target = ''
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { set href(v: string) { target = v } },
    })
  })
  afterEach(() => { cleanup(); sessionStorage.clear() })

  it('從根路徑進來的管理者：送去 /admin，不停在樂華店', () => {
    loginAt({ fromRoot: true }, session('admin'))
    expect(target).toBe('/admin')
  })
  it('從根路徑進來的店員：去自己被授權的店', () => {
    loginAt({ fromRoot: true }, session('store', ['dongmen']))
    expect(target).toBe('/store/dongmen')
  })
  it('管理者直接開某店的連結：維持在該店，不被送走', () => {
    loginAt(undefined, session('admin'))
    expect(target).toBe('')
    expect(screen.getByText('門店頁')).toBeInTheDocument()
  })
  it('央廚帳號開店的連結：照舊送回央廚首頁', () => {
    loginAt(undefined, session('kitchen'))
    expect(target).toBe('/kitchen')
  })
})
