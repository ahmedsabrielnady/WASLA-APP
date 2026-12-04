-- Which sectors have something real behind them. Read by anyone, so a signed-out visitor sees the same tiles.
-- A sector with nothing shows "قريبًا" and opens a short honest screen; the moment a provider is approved and can
-- actually take work, it opens normally by itself. The app carries no list of its own: every sector it draws gets
-- its answer here, so a sector added to this function is covered without touching the page.
-- Optional columns (nursing credentials, nursing intake) are read through the row's JSON, so this also applies to a
-- project where those drafts were never installed.
create or replace function public.sector_availability()
returns table(sector text, available boolean)
language sql stable security definer set search_path = '' as $$
  with live as (
    select p.id, p.kind, to_jsonb(p) as j
    from public.providers p
    where p.approved and p.active and not p.is_test
  ), covered as (
    select si.sector
    from public.service_items si
    join public.provider_service_coverage c on c.service_item_id = si.id and c.active
    join live l on l.id = c.provider_id
    where si.active and si.public_orderable
  )
  select 'food', exists (
    select 1 from public.products pr join live l on l.id = pr.merchant_id
    where pr.active and pr.category = 'food')
  union all
  select 'market', exists (
    select 1 from public.products pr join live l on l.id = pr.merchant_id
    where pr.active and pr.category = 'market')
  union all
  -- The shop screen is the same catalogue as the market, so it opens and closes with it.
  select 'shop', exists (
    select 1 from public.products pr join live l on l.id = pr.merchant_id
    where pr.active and pr.category = 'market')
  union all
  select 'delivery', exists (select 1 from live where kind = 'courier')
  union all
  select 'clinic', exists (select 1 from live where kind = 'doctor')
  union all
  select 'nursing', exists (
    select 1 from public.service_items si
    join public.provider_service_coverage c on c.service_item_id = si.id and c.active
    join live l on l.id = c.provider_id
    where si.sector = 'nursing' and si.active
      and coalesce((to_jsonb(si) ->> 'nursing_intake_open')::boolean, false)
      and coalesce((l.j ->> 'nursing_credential_verified')::boolean, false))
  union all
  select 'maintenance', exists (select 1 from covered where sector = 'maintenance')
  union all
  select 'car', exists (select 1 from covered where sector = 'car')
  union all
  select 'education', (
    exists (select 1 from public.courses c join live l on l.id = c.teacher_id where c.active)
    or exists (select 1 from public.tutor_sessions s join live l on l.id = s.teacher_id where s.status = 'open'));
$$;
revoke all on function public.sector_availability() from public;
grant execute on function public.sector_availability() to anon, authenticated;
