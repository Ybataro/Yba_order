-- 年終獎金專區：每年度一批，每人一列。權限同其他薪資表（只有解鎖中的管理者）。
-- 年度＝獎金所屬的營業年度（例如 2025 年度的獎金在 2026 年初發放）。
create table if not exists public.payroll_bonus (
  id         text primary key default gen_random_uuid()::text,
  year       int  not null check (year between 2000 and 2100),
  unit       text not null,            -- kitchen/lehua/xingnan/nanya，歷史另有 ximen（西門店）、other
  name       text not null,            -- 刻意存姓名不連 payroll_profiles：歷史有許多沒建檔的人
  amount     int  not null default 0,
  pos_coef   numeric not null default 1,   -- 職位係數
  perf_coef  numeric not null default 1,   -- 表現係數
  note       text not null default '',
  source     text not null default '',     -- 匯入來源（Excel 欄名）
  updated_at timestamptz not null default now(),
  unique (year, unit, name, note)
);

alter table public.payroll_bonus enable row level security;
revoke all on public.payroll_bonus from anon, authenticated;
grant select, insert, update, delete on public.payroll_bonus to anon, authenticated;
drop policy if exists payroll_only on public.payroll_bonus;
create policy payroll_only on public.payroll_bonus for all
  using ((select public.is_payroll_session())) with check ((select public.is_payroll_session()));

-- 通知 PostgREST 重讀資料表清單，否則新表只能讀、寫入會 404
notify pgrst, 'reload schema';
