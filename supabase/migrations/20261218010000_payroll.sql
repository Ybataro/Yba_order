-- 薪資模組：薪資檔、費率表、每月薪資單
-- 存取條件：管理者登入階段 ＋ 另外輸入薪資密碼（每次解鎖 8 小時）
-- 需先套用 20261218000000_login_session_and_staff_pay.sql。可重複執行。
-- 本檔不含任何員工資料。

begin;

create table if not exists public.payroll_users (
  pin_id        text primary key,
  password_hash text not null,
  updated_at    timestamptz not null default now()
);
alter table public.payroll_users enable row level security;
revoke all on public.payroll_users from anon, authenticated;

alter table public.app_sessions add column if not exists payroll_until timestamptz;

create table if not exists public.payroll_rates (
  effective_from date primary key,
  data           jsonb not null,
  note           text
);

create table if not exists public.payroll_profiles (
  id         text primary key default gen_random_uuid()::text,
  staff_id   text,          -- 連到 staff.id（帶入請假與排班用）；刻意不設外鍵，離職刪人不影響薪資紀錄
  full_name  text not null,
  unit       text not null check (unit in ('kitchen', 'lehua', 'xingnan', 'nanya')),
  sort_order int not null default 0,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.payroll_months (
  month      text not null check (month ~ '^\d{4}-\d{2}$'),
  profile_id text not null references public.payroll_profiles(id) on delete restrict,
  input      jsonb not null default '{}',
  slip       jsonb,         -- 確認鎖定時的快照（之後改薪資檔或費率，舊單不變）
  locked_at  timestamptz,
  updated_at timestamptz not null default now(),
  primary key (month, profile_id)
);

-- ── 薪資密碼 ────────────────────────────────────────────────
create or replace function public.is_payroll_session() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from app_sessions s
    join user_pins u on u.id = s.pin_id and u.is_active and u.role = 'admin'
    where s.token::text = app_request_token() and s.expires_at > now() and s.payroll_until > now()
  )
$$;

create or replace function public.payroll_status() returns json
language sql stable security definer set search_path = public, pg_temp as $$
  select json_build_object(
    'admin', public.is_admin_session(),
    'has_password', exists (select 1 from payroll_users where pin_id = app_session_pin_id()),
    'unlocked', public.is_payroll_session()
  )
$$;

-- 解鎖；連錯 5 次鎖 15 分鐘
create or replace function public.payroll_unlock(p_password text) returns json
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_pin_id text := app_session_pin_id();
  v_key text;
  v_hash text;
  v_locked_until timestamptz;
begin
  if v_pin_id is null or not is_admin_session() then
    return json_build_object('ok', false, 'reason', 'session');
  end if;
  v_key := 'pay:' || v_pin_id;
  perform pg_advisory_xact_lock(hashtext(v_key));

  select locked_until into v_locked_until from pin_attempts where pin_id = v_key;
  if v_locked_until > now() then
    return json_build_object('ok', false, 'reason', 'locked',
      'locked_minutes', ceil(extract(epoch from v_locked_until - now()) / 60));
  end if;

  select password_hash into v_hash from payroll_users where pin_id = v_pin_id;
  if v_hash is null or crypt(p_password, v_hash) <> v_hash then
    insert into pin_attempts as a (pin_id, failed_count) values (v_key, 1)
    on conflict (pin_id) do update set
      failed_count = a.failed_count + 1,
      locked_until = case when a.failed_count + 1 >= 5 then now() + interval '15 minutes' end;
    return json_build_object('ok', false, 'reason', 'wrong');
  end if;

  delete from pin_attempts where pin_id = v_key;
  update app_sessions set payroll_until = now() + interval '8 hours'
  where token::text = app_request_token();
  return json_build_object('ok', true);
end $$;

-- 第一次設定，或已解鎖時修改
create or replace function public.payroll_set_password(p_new text) returns json
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_pin_id text := app_session_pin_id();
begin
  if v_pin_id is null or not is_admin_session() then
    return json_build_object('ok', false, 'reason', 'session');
  end if;
  if exists (select 1 from payroll_users where pin_id = v_pin_id) and not is_payroll_session() then
    return json_build_object('ok', false, 'reason', 'locked_out');
  end if;
  if length(coalesce(p_new, '')) < 6 then
    return json_build_object('ok', false, 'reason', 'short');
  end if;

  insert into payroll_users (pin_id, password_hash) values (v_pin_id, crypt(p_new, gen_salt('bf')))
  on conflict (pin_id) do update set password_hash = excluded.password_hash, updated_at = now();
  update app_sessions set payroll_until = now() + interval '8 hours'
  where token::text = app_request_token();
  return json_build_object('ok', true);
end $$;

create or replace function public.payroll_lock() returns void
language sql security definer set search_path = public, pg_temp as $$
  update app_sessions set payroll_until = null where token::text = app_request_token()
$$;

-- ── 權限：只有解鎖中的管理者看得到、改得到 ──────────────────
do $$
declare t text;
begin
  foreach t in array array['payroll_rates', 'payroll_profiles', 'payroll_months'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
    execute format('drop policy if exists payroll_only on public.%I', t);
    execute format('create policy payroll_only on public.%I for all using ((select public.is_payroll_session())) with check ((select public.is_payroll_session()))', t);
  end loop;
end $$;

-- ── 費率（政府公告值，非個資） ───────────────────────────────
insert into public.payroll_rates (effective_from, data, note) values
('2026-01-01', '{"laborOrdinaryPct":11.5,"laborEmploymentPct":1,"laborEmployeeShare":0.2,"laborEmployerShare":0.7,"healthPct":5.17,"healthEmployeeShare":0.3,"healthEmployerShare":0.6,"healthAvgDependents":1.56,"pensionEmployerPct":6,"minMonthlyWage":29500,"minHourlyWage":196,"laborGrades":[11100,12540,13500,15840,16500,17280,17880,19047,20008,21009,22000,23100,24000,25250,26400,27600,28590,29500,30300,31800,33300,34800,36300,38200,40100,42000,43900,45800],"healthGrades":[29500,30300,31800,33300,34800,36300,38200,40100,42000,43900,45800,48200,50600,53000,55400,57800,60800,63800,66800,69800,72800,76500,80200,83900,87600,92100,96600,101100,105600,110100,115500,120900,126300,131700,137100,142500,147900,150000,156400,162800,169200,175600,182000,189500,197000,204500,212000,219500,228200,236900,245600,254300,263000,273000,283000,293000,303000,313000],"pensionGrades":[1500,3000,4500,6000,7500,8700,9900,11100,12540,13500,15840,16500,17280,17880,19047,20008,21009,22000,23100,24000,25250,26400,27600,28590,29500,30300,31800,33300,34800,36300,38200,40100,42000,43900,45800,48200,50600,53000,55400,57800,60800,63800,66800,69800,72800,76500,80200,83900,87600,92100,96600,101100,105600,110100,115500,120900,126300,131700,137100,142500,147900,150000]}', '115 年'),
('2027-01-01', '{"laborOrdinaryPct":12,"laborEmploymentPct":1,"laborEmployeeShare":0.2,"laborEmployerShare":0.7,"healthPct":5.17,"healthEmployeeShare":0.3,"healthEmployerShare":0.6,"healthAvgDependents":1.56,"pensionEmployerPct":6,"minMonthlyWage":30900,"minHourlyWage":205,"laborGrades":[11100,12540,13500,15840,16500,17280,17880,19047,20008,21009,22000,23100,24000,25250,26400,27600,28590,29500,30900,31800,33300,34800,36300,38200,40100,42000,43900,45800],"healthGrades":[30900,31800,33300,34800,36300,38200,40100,42000,43900,45800,48200,50600,53000,55400,57800,60800,63800,66800,69800,72800,76500,80200,83900,87600,92100,96600,101100,105600,110100,115500,120900,126300,131700,137100,142500,147900,150000,156400,162800,169200,175600,182000,189500,197000,204500,212000,219500,228200,236900,245600,254300,263000,273000,283000,293000,303000,313000],"pensionGrades":[1500,3000,4500,6000,7500,8700,9900,11100,12540,13500,15840,16500,17280,17880,19047,20008,21009,22000,23100,24000,25250,26400,27600,28590,29500,30900,31800,33300,34800,36300,38200,40100,42000,43900,45800,48200,50600,53000,55400,57800,60800,63800,66800,69800,72800,76500,80200,83900,87600,92100,96600,101100,105600,110100,115500,120900,126300,131700,137100,142500,147900,150000]}', '116 年；健保費率尚未公告，暫沿用 5.17%；健保分級表依 115/12/1 衛福部預告草案')
on conflict (effective_from) do nothing;

commit;

notify pgrst, 'reload schema';
