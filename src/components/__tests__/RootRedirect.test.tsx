import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { RootRedirect } from '@/App'

const SESSION_KEY = 'yba_auth_session'
const login = (role: string, allowedStores: string[] = []) =>
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ staffId: 'x', staffName: 'x', role, allowedStores, loginAt: Date.now(), token: 't' }))

function Where() {
  const loc = useLocation()
  return <p>{loc.pathname}|{(loc.state as { fromRoot?: boolean } | null)?.fromRoot ? 'fromRoot' : 'plain'}</p>
}
function openRoot() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('直接輸入網址（根路徑）', () => {
  afterEach(() => { cleanup(); sessionStorage.clear() })

  it('未登入：到登入畫面（/store/lehua），並標記從根路徑進來', () => {
    openRoot()
    expect(screen.getByText('/store/lehua|fromRoot')).toBeInTheDocument()
  })
  it('管理者已登入：直接進管理首頁，不經過樂華店', () => {
    login('admin')
    openRoot()
    expect(screen.getByText('/admin|fromRoot')).toBeInTheDocument()
  })
  it('央廚已登入：進央廚首頁', () => {
    login('kitchen')
    openRoot()
    expect(screen.getByText('/kitchen|fromRoot')).toBeInTheDocument()
  })
  it('店員已登入：進自己被授權的店', () => {
    login('store', ['dongmen'])
    openRoot()
    expect(screen.getByText('/store/dongmen|fromRoot')).toBeInTheDocument()
  })
})
