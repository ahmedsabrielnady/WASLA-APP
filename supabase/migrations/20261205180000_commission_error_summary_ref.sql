-- The console commission-error line carries the order number a human recognises, not a uuid.

create or replace function public.staff_commission_error_summary()
returns jsonb language plpgsql security definer set search_path to ''
as $f$
declare v jsonb;
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  select jsonb_build_object(
    'errors', (select count(*) from public.platform_commission_errors),
    'newest_at', (select created_at from public.platform_commission_errors order by id desc limit 1),
    'newest_order_ref', (select o.ref from public.platform_commission_errors e join public.orders o on o.id = e.order_id order by e.id desc limit 1),
    'newest_reason', (select left(coalesce(e.reason, '') || ' · ' || coalesce(e.sqlstate, ''), 120) from public.platform_commission_errors e order by e.id desc limit 1)
  ) into v;
  return v;
end $f$;
