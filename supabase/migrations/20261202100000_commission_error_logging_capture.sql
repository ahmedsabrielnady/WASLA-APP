-- Captures the live definition of the commission trigger wrapper so the repository
-- matches the database. It was already running on TEST and PROD before this file.
--
-- Behaviour, unchanged by this file:
--   * an order status change is never blocked by the commission ledger;
--   * a ledger failure is written to platform_commission_errors with the order, sector,
--     sqlstate, delivery time and the policy snapshot in force at that moment;
--   * the log insert has its own exception handler, so a failing log cannot propagate;
--   * no historical rows are created or backfilled.
create or replace function public.accrue_platform_commission() returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if new.status is distinct from 'done' or old.status is not distinct from 'done' then
    return new;
  end if;
  perform public.accrue_platform_commission_core(new.id);
  return new;
exception when others then
  declare
    v_policy jsonb;
    v_delivered timestamptz;
  begin
    v_policy := public.platform_commission_policy();
    v_delivered := public.platform_commission_delivered_at(new.id);
    insert into public.platform_commission_errors (order_id, sector, sqlstate, delivered_at, policy)
    values (new.id, new.sector, sqlstate, v_delivered, v_policy);
  exception when others then
    null;
  end;
  raise warning 'platform commission accrual failed for order % (sqlstate %)', new.id, sqlstate;
  return new;
end $function$;
