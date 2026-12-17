import { createClient } from '@supabase/supabase-js'
import { getSession } from '@/lib/auth'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

// 登入後的每個請求帶上憑證，資料庫的 RLS 依此判斷是否為管理者
const fetchWithSessionToken: typeof fetch = (input, init) => {
  const token = getSession()?.token
  if (!token) return fetch(input, init)
  const headers = new Headers(init?.headers)
  headers.set('x-app-token', token)
  return fetch(input, { ...init, headers })
}

export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: fetchWithSessionToken } })
  : null
