-- Reversed orders (cancelled after cash was recorded) are not counted as collected or due; they are reported on their own.
create or replace function public.admin_payment_summary(p_days integer default 14)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare v_role text; v_since timestamptz := now() - (greatest(1, least(coalesce(p_days,14), 90)) || ' days')::interval;
begin
  select role into v_role from profiles where id = auth.uid();
  if v_role is distinct from 'admin' then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'days', p_days,
    'totals', (select jsonb_build_object(
        'due_egp', coalesce(sum(payment_due_egp) filter (where payment_status not in ('void','reversed')), 0),
        'collected_egp', coalesce(sum(payment_collected_egp) filter (where payment_status in ('collected','short')), 0),
        'open_egp', coalesce(sum(payment_due_egp) filter (where payment_status = 'due' and status <> 'cancelled'), 0),
        'void_egp', coalesce(sum(payment_due_egp) filter (where payment_status = 'void'), 0),
        'reversed_egp', coalesce(sum(payment_collected_egp) filter (where payment_status = 'reversed'), 0),
        'reversed_count', count(*) filter (where payment_status = 'reversed'),
        'corrected_count', count(*) filter (where payment_status in ('short','unpaid') or (payment_status = 'collected' and not payment_auto and payment_collected_at is not null)))
      from orders where created_at >= v_since),
    'days_rows', coalesce((select jsonb_agg(d order by d.day desc) from (
        select (created_at at time zone 'Africa/Cairo')::date as day, count(*)::int as orders,
          coalesce(sum(payment_due_egp) filter (where payment_status not in ('void','reversed')), 0)::int as due_egp,
          coalesce(sum(payment_collected_egp) filter (where payment_status in ('collected','short')), 0)::int as collected_egp,
          coalesce(sum(payment_due_egp) filter (where payment_status = 'due' and status <> 'cancelled'), 0)::int as open_egp
        from orders where created_at >= v_since group by 1) d), '[]'::jsonb),
    'merchants', coalesce((select jsonb_agg(m order by m.due_egp desc) from (
        select coalesce(p.display_name, 'بدون متجر') as name, count(*)::int as orders,
          coalesce(sum(o.payment_due_egp) filter (where o.payment_status not in ('void','reversed')), 0)::int as due_egp,
          coalesce(sum(o.payment_collected_egp) filter (where o.payment_status in ('collected','short')), 0)::int as collected_egp,
          coalesce(sum(o.payment_due_egp) filter (where o.payment_status = 'due' and o.status <> 'cancelled'), 0)::int as open_egp,
          count(*) filter (where o.payment_status in ('short','unpaid'))::int as corrected
        from orders o left join providers p on p.id = o.provider_id where o.created_at >= v_since
        group by 1 order by 3 desc limit 30) m), '[]'::jsonb)
  );
end $$;
revoke all on function public.admin_payment_summary(integer) from public, anon;
grant execute on function public.admin_payment_summary(integer) to authenticated;
