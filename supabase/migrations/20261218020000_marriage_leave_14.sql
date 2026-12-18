-- 婚假自 2026-10-01 起由 8 天改為 14 天（勞工請假規則第 2 條）
-- 10/1 前已把 8 天休完的人不適用；其餘 2026 年起的額度改為 14 天。可重複執行。
update public.leave_balances b
set total_days = 14
where b.leave_type = 'marriage_leave'
  and b.year >= 2026
  and b.total_days = 8
  and coalesce((
    select sum(r.leave_days) from public.leave_requests r
    where r.staff_id = b.staff_id and r.leave_type = 'marriage_leave'
      and r.status = 'approved' and r.end_date < date '2026-10-01'
  ), 0) < 8;
