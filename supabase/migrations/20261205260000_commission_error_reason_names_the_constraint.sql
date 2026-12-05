-- The error row said only "accrual failed", which tells a reader nothing about what rejected the write.
-- The row now names the constraint when the database raised one, otherwise the message, so the console
-- line is enough to diagnose it without going back for data.

create or replace function public.accrue_platform_commission() returns trigger
language plpgsql security definer set search_path to '' as $function$
declare
  v_policy jsonb;
  v_delivered timestamptz;
  v_state text;
  v_constraint text;
  v_message text;
  v_reason text;
begin
  if new.status is distinct from 'done' or old.status is not distinct from 'done' then
    return new;
  end if;
  perform public.accrue_platform_commission_core(new.id);
  return new;
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_message = message_text;
  v_reason := left('accrual failed: ' || coalesce(nullif(v_constraint, ''), nullif(v_message, ''), 'unknown'), 300);
  begin
    v_policy := public.platform_commission_policy();
    v_delivered := public.platform_commission_delivered_at(new.id);
    insert into public.platform_commission_errors (order_id, sector, sqlstate, reason, delivered_at, policy)
    values (new.id, new.sector, coalesce(v_state, sqlstate), v_reason, v_delivered, v_policy);
  exception when others then
    null;
  end;
  raise warning 'platform commission accrual failed for order % (sqlstate %, constraint %)',
    new.id, coalesce(v_state, sqlstate), coalesce(nullif(v_constraint, ''), 'none');
  return new;
end $function$;
