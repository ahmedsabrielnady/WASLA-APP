-- Applied directly to PROD on 2 Jan 2027 by the implementation agent, on Ahmed's decision.
-- Nursing commission is 10% (1000 bp) platform-wide: the existing nursing provider is set, and a
-- new technician provider with no explicit rate gets 10% at insert time. Every commission
-- calculation funnels through public.provider_commission_bp(), which reads providers.commission_bp.
update public.providers set commission_bp = 1000
 where display_name = 'مركز الياسين للتمريض المنزلي' and is_test = false;

create or replace function public.providers_nursing_commission_default()
returns trigger language plpgsql set search_path to '' as $fn$
begin
  if new.kind = 'technician' and coalesce(new.commission_bp, 0) = 0 then
    new.commission_bp := 1000;
  end if;
  return new;
end $fn$;

drop trigger if exists providers_nursing_commission_default on public.providers;
create trigger providers_nursing_commission_default
  before insert on public.providers
  for each row execute function public.providers_nursing_commission_default();

revoke execute on function public.providers_nursing_commission_default() from public, anon, authenticated;
