-- Which sectors have at least one approved provider behind them. Read by anyone, so signed-out visitors see the same tiles.
-- A sector with none shows "قريبًا" and opens a short honest screen; the moment a provider is approved it opens normally.
create or replace function public.sector_availability()
returns table(sector text, available boolean)
language sql stable security definer set search_path = '' as $$
  select 'food', exists (
    select 1 from public.products pr join public.providers p on p.id = pr.merchant_id
    where pr.category = 'food' and pr.active and p.approved and p.active and not p.is_test)
  union all
  select 'delivery', exists (
    select 1 from public.providers p where p.kind = 'courier' and p.approved and p.active and not p.is_test)
  union all
  select 'clinic', exists (
    select 1 from public.providers p where p.kind = 'doctor' and p.approved and p.active and not p.is_test)
$$;
revoke all on function public.sector_availability() from public;
grant execute on function public.sector_availability() to anon, authenticated;
