-- wasla-test ONLY. Diagnostic for the staff operations panel: how many commission accrual
-- failures the ledger has recorded, and the newest one. Read-only, staff only, no workflow.
create or replace function public.staff_commission_error_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if not coalesce(public.is_staff(), false) then raise exception 'غير مصرح' using errcode = '42501'; end if;
  select jsonb_build_object(
    'errors', count(*),
    'newest_at', max(created_at),
    'newest_order_id', (select e.order_id from public.platform_commission_errors e order by e.created_at desc limit 1),
    'newest_sqlstate', (select e.sqlstate from public.platform_commission_errors e order by e.created_at desc limit 1)
  ) into v
  from public.platform_commission_errors;
  return v;
end $$;
revoke all on function public.staff_commission_error_summary() from public, anon;
grant execute on function public.staff_commission_error_summary() to authenticated;
