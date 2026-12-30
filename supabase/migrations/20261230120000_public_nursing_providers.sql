-- The nursing section shows the services and the form, but never names the provider behind them.
-- A visitor should see who is coming to the house before he asks: name, what he does, where, and his
-- photo. Read-only and public; the credential flag is the gate, so an unverified provider stays hidden.

create or replace view public.public_nursing_providers as
select
  p.id,
  p.display_name,
  coalesce(
    nullif(btrim(p.specialty), ''),
    (
      select string_agg(si.name, ' · ' order by si.id)
      from public.provider_service_coverage c
      join public.service_items si on si.id = c.service_item_id
      where c.provider_id = p.id and c.active
    )
  ) as specialty,
  nullif(btrim(p.area), '') as area,
  p.photo_url,
  (
    select array_agg(si.name order by si.id)
    from public.provider_service_coverage c
    join public.service_items si on si.id = c.service_item_id
    where c.provider_id = p.id and c.active
  ) as services
from public.providers p
where p.kind in ('doctor', 'technician')
  and p.approved
  and p.active
  and not p.is_test
  and p.nursing_credential_verified;

revoke all on public.public_nursing_providers from public;
grant select on public.public_nursing_providers to anon, authenticated;
