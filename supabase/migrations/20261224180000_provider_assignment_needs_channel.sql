-- An order is only assigned to a provider the platform can actually alert.
--
-- The rule (24 Dec): a provider with no channel keeps his account, but no order is sent into a void.
-- Approval stays free, because the owner has to be able to approve a provider standing in front of him
-- (8 Dec). What waits for a channel is the assignment, not the approval.
--
-- merchant_has_channel() already means a real delivery path: a linked Telegram chat, or a registered
-- push device while the sender URL and the hook are both in the vault. A phone number in
-- provider_contacts is contact information, not a channel, and stays out of this check.
--
-- When nobody reachable covers the item, assign_service_order() returns null and the existing alert
-- takes over: the owner is told to assign the order by hand, and the stalled-order line carries the
-- merchant's WhatsApp as one tap.

create or replace function public.service_order_pick_provider(p_order uuid, p_exclude uuid[] default '{}'::uuid[])
returns uuid
language plpgsql
security definer
set search_path to ''
as $f$
declare v_item int; v_sector text; v_pid uuid;
begin
  select o.item_id, o.sector into v_item, v_sector from public.orders o where o.id = p_order;
  if v_item is null or v_sector is null or v_sector not in ('maintenance','car') then return null; end if;
  select p.id into v_pid
  from public.providers p
  join public.provider_service_coverage c
    on c.provider_id = p.id and c.service_item_id = v_item and c.active
  where p.approved and p.active and not p.is_test
    and p.kind in ('technician','merchant')
    -- No channel, no order: a request nobody can hear is a lost sale and a manual relay.
    and public.merchant_has_channel(p.user_id)
    and not (p.id = any(coalesce(p_exclude, '{}'::uuid[])))
  order by p.last_order_assigned_at nulls first, p.id
  limit 1;
  return v_pid;
end $f$;

revoke all on function public.service_order_pick_provider(uuid, uuid[]) from public;

-- The alert has to name which of the two cases it is: nobody covers the item, or the one who covers it
-- cannot be alerted. Otherwise the owner reads "no technician available" while a technician is waiting
-- for a link.
create or replace function public.orders_auto_assign_service()
returns trigger
language plpgsql
security definer
set search_path to ''
as $f$
declare v_pid uuid; v_any boolean;
begin
  v_pid := public.assign_service_order(new.id, 'auto');
  if v_pid is null then
    select exists (
      select 1 from public.providers p
        join public.provider_service_coverage c
          on c.provider_id = p.id and c.service_item_id = new.item_id and c.active
       where p.approved and p.active and not p.is_test
         and p.kind in ('technician','merchant')
    ) into v_any;
    begin
      perform public.owner_telegram_send(
        'طلب خدمة محتاج إسناد يدوي' || E'\n'
        || 'رقم الطلب: ' || coalesce(new.ref, '')
        || case when v_any
                then E'\nالفني المعتمد للخدمة دي مش مربوط بقناة تنبيه، فالطلب مش بيتسند له.'
                else E'\nمفيش فني معتمد متاح للخدمة دي دلوقتي.' end
      );
    exception when others then
      null;
    end;
  end if;
  return new;
exception when others then
  return new;
end $f$;

-- Trigger function: no role calls it directly, same as the version it replaces.
revoke all on function public.orders_auto_assign_service() from public, anon, authenticated;
