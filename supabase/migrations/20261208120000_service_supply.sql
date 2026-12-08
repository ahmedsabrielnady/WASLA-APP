-- Which services have a provider who can actually deliver them.
--
-- Read by anyone, so a signed-out visitor gets the same answer the app draws from: a service with no
-- covered provider shows «قريبًا» where its card would be, instead of an «اطلب الخدمة» button nobody
-- can answer. The app carries no list of its own, so this cannot go stale by hand.
--
-- A provider counts only when it is approved, active, not a test row, and its coverage row is active.
-- Test rows are excluded on purpose: a test provider behind a service is exactly what a real customer
-- would find, which is nothing.
--
-- Optional columns are read through the row's JSON so this also applies to a project where a column
-- was never added (TEST and PROD drift on both tables).
create or replace function public.service_supply()
returns table(service_item_id bigint, covered boolean)
language sql stable security definer set search_path = '' as $$
  select si.id,
    exists (
      select 1
      from public.provider_service_coverage c
      join public.providers p on p.id = c.provider_id
      where c.service_item_id = si.id
        and coalesce((to_jsonb(c) ->> 'active')::boolean, true)
        and coalesce((to_jsonb(p) ->> 'approved')::boolean, false)
        and coalesce((to_jsonb(p) ->> 'active')::boolean, false)
        and not coalesce((to_jsonb(p) ->> 'is_test')::boolean, false)
    )
  from public.service_items si
  where coalesce((to_jsonb(si) ->> 'active')::boolean, false);
$$;

revoke all on function public.service_supply() from public;
grant execute on function public.service_supply() to anon, authenticated;
