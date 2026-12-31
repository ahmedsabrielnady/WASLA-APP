-- When the five minutes run out the order moves to the next provider, and the one who missed it gets no sign
-- at all: the card is simply gone. That reads as a broken platform, not as a missed order. This returns the
-- assignments he lost in the last 12 hours so his screen can say «فاتك طلب» once, then it ages out by itself.
create or replace function public.provider_missed_orders()
returns table(ref text, sector text, closed_at timestamptz)
language sql
stable
security definer
set search_path = 'public'
as $function$
  select o.ref, o.sector, a.closed_at
  from public.order_assignments a
  join public.orders o on o.id = a.order_id
  join public.providers p on p.id = a.provider_id
  where p.user_id = auth.uid()
    and a.outcome = 'timeout'
    and a.closed_at is not null
    and a.closed_at > pg_catalog.now() - interval '12 hours'
  order by a.closed_at desc
  limit 3
$function$;

revoke all on function public.provider_missed_orders() from public, anon;
grant execute on function public.provider_missed_orders() to authenticated;
