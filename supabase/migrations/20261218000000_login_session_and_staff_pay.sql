-- 第 0 步資安
--   1. PIN 改在資料庫端驗證，成功後發登入憑證（前端以 x-app-token 帶回）
--   2. 公開金鑰讀不到 user_pins.pin_hash；只有管理者登入階段能寫 user_pins
--   3. 薪資欄位搬到 staff_pay，只有管理者登入階段讀寫
-- 可重複執行（staging 每日由 prod 重灌後會再套一次）。
-- ⚠️ 套用後舊版前端無法登入，必須與新版前端一起上線。

begin;

-- ── 登入憑證與錯誤次數（公開金鑰完全碰不到） ─────────────────
create table if not exists public.app_sessions (
  token      uuid primary key default gen_random_uuid(),
  pin_id     text not null,
  expires_at timestamptz not null
);

create table if not exists public.pin_attempts (
  pin_id       text primary key,
  failed_count int not null default 0,
  locked_until timestamptz
);

alter table public.app_sessions enable row level security;
alter table public.pin_attempts enable row level security;
revoke all on public.app_sessions, public.pin_attempts from anon, authenticated;

-- ── 目前請求帶的登入憑證是誰 ────────────────────────────────
create or replace function public.app_request_token() returns text
language sql stable set search_path = public, pg_temp as $$
  select nullif(current_setting('request.headers', true), '')::json ->> 'x-app-token'
$$;

create or replace function public.app_session_pin_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select s.pin_id
  from app_sessions s
  join user_pins u on u.id = s.pin_id and u.is_active
  where s.token::text = app_request_token() and s.expires_at > now()
$$;

create or replace function public.is_admin_session() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from user_pins where id = app_session_pin_id() and role = 'admin')
$$;

-- ── 登入：連錯 5 次鎖 15 分鐘；之後每錯一次再鎖 15 分鐘，成功才歸零 ──
-- 注意：密碼錯誤用回傳值表示，不可 raise，否則錯誤次數會一起被回滾
create or replace function public.app_login(p_pin_id text, p_pin text) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_locked_until timestamptz;
  v_token uuid;
begin
  if not exists (select 1 from user_pins where id = p_pin_id and is_active) then
    return json_build_object('ok', false);
  end if;

  -- 同一帳號的嘗試排隊處理，避免同時大量猜測繞過次數限制
  perform pg_advisory_xact_lock(hashtext(p_pin_id));

  select locked_until into v_locked_until from pin_attempts where pin_id = p_pin_id;
  if v_locked_until > now() then
    return json_build_object('ok', false,
      'locked_minutes', ceil(extract(epoch from v_locked_until - now()) / 60));
  end if;

  if not exists (
    select 1 from user_pins
    where id = p_pin_id and pin_hash = encode(sha256(convert_to(p_pin, 'UTF8')), 'hex')
  ) then
    insert into pin_attempts as a (pin_id, failed_count) values (p_pin_id, 1)
    on conflict (pin_id) do update set
      failed_count = a.failed_count + 1,
      locked_until = case when a.failed_count + 1 >= 5 then now() + interval '15 minutes' end;
    return json_build_object('ok', false);
  end if;

  delete from pin_attempts where pin_id = p_pin_id;
  delete from app_sessions where expires_at < now();
  insert into app_sessions (pin_id, expires_at)
  values (p_pin_id, now() + interval '30 days')
  returning token into v_token;

  return json_build_object('ok', true, 'token', v_token);
end $$;

-- ── 改自己的 PIN；p_new_pin 為 null 時只驗舊 PIN ──────────────
create or replace function public.app_change_pin(p_old_pin text, p_new_pin text default null) returns json
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_pin_id text := app_session_pin_id();
  v_locked_until timestamptz;
begin
  if v_pin_id is null then
    return json_build_object('ok', false, 'reason', 'session');
  end if;

  perform pg_advisory_xact_lock(hashtext(v_pin_id));

  select locked_until into v_locked_until from pin_attempts where pin_id = v_pin_id;
  if v_locked_until > now() then
    return json_build_object('ok', false, 'reason', 'locked',
      'locked_minutes', ceil(extract(epoch from v_locked_until - now()) / 60));
  end if;

  if not exists (
    select 1 from user_pins
    where id = v_pin_id and pin_hash = encode(sha256(convert_to(p_old_pin, 'UTF8')), 'hex')
  ) then
    insert into pin_attempts as a (pin_id, failed_count) values (v_pin_id, 1)
    on conflict (pin_id) do update set
      failed_count = a.failed_count + 1,
      locked_until = case when a.failed_count + 1 >= 5 then now() + interval '15 minutes' end;
    return json_build_object('ok', false, 'reason', 'wrong_pin');
  end if;

  if p_new_pin is not null then
    if p_new_pin !~ '^[0-9]{4}$' then
      return json_build_object('ok', false, 'reason', 'format');
    end if;
    update user_pins
    set pin_hash = encode(sha256(convert_to(p_new_pin, 'UTF8')), 'hex'), updated_at = now()
    where id = v_pin_id;
  end if;

  return json_build_object('ok', true);
end $$;

-- ── PIN 一改（本人或管理者重設）：踢掉其他裝置的登入、解除鎖定 ──
create or replace function public.revoke_sessions_on_pin_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from app_sessions where pin_id = new.id and token::text is distinct from app_request_token();
  delete from pin_attempts where pin_id = new.id;
  return new;
end $$;

drop trigger if exists user_pins_revoke_sessions on public.user_pins;
create trigger user_pins_revoke_sessions
  after update of pin_hash on public.user_pins
  for each row when (old.pin_hash is distinct from new.pin_hash)
  execute function public.revoke_sessions_on_pin_change();

-- ── user_pins：讀不到 pin_hash；寫入限管理者 ─────────────────
revoke all on public.user_pins from anon, authenticated;
grant select (id, staff_id, role, allowed_stores, is_active, created_at, updated_at, can_schedule,
              allowed_pages, can_popup, is_leave_approver, leave_approver_scope, leave_approver_order)
  on public.user_pins to anon, authenticated;
grant insert, update, delete on public.user_pins to anon, authenticated;

drop policy if exists anon_all_user_pins on public.user_pins;
drop policy if exists user_pins_read on public.user_pins;
drop policy if exists user_pins_admin_insert on public.user_pins;
drop policy if exists user_pins_admin_update on public.user_pins;
drop policy if exists user_pins_admin_delete on public.user_pins;
create policy user_pins_read on public.user_pins for select using (true);
create policy user_pins_admin_insert on public.user_pins for insert with check ((select public.is_admin_session()));
create policy user_pins_admin_update on public.user_pins for update
  using ((select public.is_admin_session())) with check ((select public.is_admin_session()));
create policy user_pins_admin_delete on public.user_pins for delete using ((select public.is_admin_session()));

-- ── 薪資：搬到只有管理者讀得到的表 ───────────────────────────
create table if not exists public.staff_pay (
  staff_id       text primary key references public.staff(id) on delete cascade,
  hourly_rate    numeric not null default 0,
  monthly_salary integer not null default 0
);

insert into public.staff_pay (staff_id, hourly_rate, monthly_salary)
select id, coalesce(hourly_rate, 0), coalesce(monthly_salary, 0)
from public.staff
where coalesce(hourly_rate, 0) <> 0 or coalesce(monthly_salary, 0) <> 0
on conflict (staff_id) do nothing;

-- 舊欄位歸零（資料已在 staff_pay）。欄位本身先保留，確認穩定後再另行移除
update public.staff set hourly_rate = 0, monthly_salary = 0
where coalesce(hourly_rate, 0) <> 0 or coalesce(monthly_salary, 0) <> 0;

alter table public.staff_pay enable row level security;
revoke all on public.staff_pay from anon, authenticated;
grant select, insert, update, delete on public.staff_pay to anon, authenticated;
drop policy if exists staff_pay_admin on public.staff_pay;
create policy staff_pay_admin on public.staff_pay for all
  using ((select public.is_admin_session())) with check ((select public.is_admin_session()));

commit;

notify pgrst, 'reload schema';
