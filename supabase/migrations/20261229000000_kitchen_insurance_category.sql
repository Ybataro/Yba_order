-- 盈餘統計：央廚新增「勞健保費用」（公司負擔：勞保＋健保＋勞退），排在人事成本後面
-- 薪資管理鎖定／按「盈餘統計」時會寫入 k_insurance。可重複執行。
begin;
update expense_categories set sort_order = sort_order + 1
  where store_id = 'kitchen' and sort_order >= 2
    and not exists (select 1 from expense_categories where id = 'k_insurance');
insert into expense_categories (id, label, store_id, sort_order, is_auto, auto_field, auto_rate)
  values ('k_insurance', '勞健保費用', 'kitchen', 2, false, null, null)
  on conflict (id) do nothing;
commit;
