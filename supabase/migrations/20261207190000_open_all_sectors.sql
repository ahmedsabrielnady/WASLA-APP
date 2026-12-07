-- Ahmed, 7 Dec 7:09 PM: every section opens to the customer at once, no staged rollout. A section is
-- no longer hidden for lack of supply: its page opens and tells the truth about what is inside, and an
-- empty one invites the visitor to register as the provider it is missing. Supply still decides the
-- content, never the access.

update public.service_items set public_orderable = true where active;

create or replace function public.sector_availability()
returns table (sector text, available boolean)
language sql
stable
security definer
set search_path to ''
as $f$
  select s.code, true
  from (values ('clinic'), ('nursing'), ('food'), ('market'), ('shop'),
               ('maintenance'), ('education'), ('car'), ('delivery')) as s(code);
$f$;
grant execute on function public.sector_availability() to anon, authenticated;
