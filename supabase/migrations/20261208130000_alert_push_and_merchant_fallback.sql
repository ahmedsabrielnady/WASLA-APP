-- Two changes to how an alert reaches a person (Ahmed, 8 Dec):
--
-- 1. THE DAILY «قناة التنبيه واقعة» PUSH STOPS. It fired every morning because no merchant has linked
--    Telegram, a setup gap the owner already knows about. An alarm that repeats about something nobody
--    has fixed teaches him to ignore alarms. The check keeps running and keeps writing
--    platform_health_checks, which the ops console shows quietly as a setup item (staff_channel_health).
--    A push now happens only when the verdict flips, or when the gap is already costing a sale: a real
--    order is waiting and its merchant has no channel to be reached on.
--
-- 2. A MERCHANT WITH NO CHANNEL NO LONGER SWALLOWS THE ORDER. The merchant alert forwards to the
--    merchant's Telegram chat; when there is no chat and no WhatsApp number on file, the same order now
--    reaches the owner with the store, the order number and the account phone, so he can relay it.
--    It goes through owner_telegram_send(), so quiet hours, queueing and the send log apply to it like
--    every other owner alert.
--
-- Both are additive: channel_health_check() and notify_telegram_alert() keep their bodies untouched,
-- so the merchant path, the bell row and the customer messages behave exactly as they did.

-- ---------- 1. no repeat push for a gap that is already known ----------

create or replace function public.channel_health_push_allowed()
returns boolean language plpgsql stable security definer set search_path = '' as $function$
declare
  v_now boolean; v_prev boolean; v_stuck int;
begin
  -- The verdict this push belongs to, and the one before it: a flip is news.
  select ok into v_now from public.platform_health_checks order by ran_at desc limit 1;
  select ok into v_prev from public.platform_health_checks order by ran_at desc offset 1 limit 1;
  -- A real order waiting on a merchant nobody can reach is the gap costing money right now.
  select count(*) into v_stuck
    from public.orders o
    join public.providers p on p.id = o.provider_id
   where o.status in ('new', 'confirmed', 'in_progress')
     and not coalesce(o.is_test, false)
     and not exists (select 1 from public.provider_telegram t
                      where t.user_id = p.user_id and t.chat_id is not null)
     and not exists (select 1 from public.provider_contacts c
                      where c.provider_id = p.id and c.phone ~ '^01[0-9]{9}$');
  return v_prev is distinct from v_now or v_stuck > 0;
end $function$;

revoke all on function public.channel_health_push_allowed() from public, anon, authenticated;
grant execute on function public.channel_health_push_allowed() to service_role;

-- channel_health_check() inserts its own platform_health_checks row immediately before the bell row,
-- so by the time this runs the newest verdict is the one being announced.
create or replace function public.channel_health_dedupe()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if new.kind <> 'channel_health' then return new; end if;
  if public.channel_health_push_allowed() then return new; end if;
  return null;
end $function$;

revoke all on function public.channel_health_dedupe() from public, anon, authenticated;
grant execute on function public.channel_health_dedupe() to service_role;

drop trigger if exists notifications_channel_health_dedupe on public.notifications;
create trigger notifications_channel_health_dedupe before insert on public.notifications
for each row execute function public.channel_health_dedupe();

-- The stack of unread repeats already in the bell is what taught him to ignore it. Keep the newest
-- unseen one and clear the rest; the ops console still carries the state.
update public.notifications n
   set read_at = now()
 where n.kind = 'channel_health'
   and n.read_at is null
   and n.id not in (select id from (
        select id from public.notifications
         where kind = 'channel_health' and read_at is null
         order by created_at desc limit 1) newest);

-- ---------- 2. a merchant nobody can reach: the owner relays ----------

create or replace function public.merchant_unreachable_owner_alert()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare
  v_store text; v_phone text; v_ref text; v_name text; v_qty int; v_is_test boolean;
begin
  if new.kind <> 'provider_new_order' then return null; end if;
  select coalesce(o.is_test, false), o.ref, nullif(o.product_name, ''), o.quantity
    into v_is_test, v_ref, v_name, v_qty
    from public.orders o where o.id = new.ref_id;
  if coalesce(v_is_test, false) then return null; end if;
  -- Any channel at all means the merchant path already carries it.
  if exists (select 1 from public.provider_telegram t
              where t.user_id = new.user_id and t.chat_id is not null) then return null; end if;
  if exists (select 1 from public.provider_contacts c
               join public.providers p on p.id = c.provider_id
              where p.user_id = new.user_id and c.phone ~ '^01[0-9]{9}$') then return null; end if;
  select p.display_name, pr.phone into v_store, v_phone
    from public.providers p left join public.profiles pr on pr.id = p.user_id
   where p.user_id = new.user_id
   order by p.created_at desc limit 1;
  perform public.owner_telegram_send(
    'طلب جديد ومفيش قناة توصّله للتاجر'
    || E'\nالمتجر: ' || coalesce(v_store, 'متجر')
    || case when v_ref is not null then E'\nرقم الطلب: ' || v_ref else '' end
    || case when v_name is not null then E'\nالمنتج: ' || left(v_name, 80)
            || case when coalesce(v_qty, 1) > 1 then ' × ' || v_qty::text else '' end else '' end
    || case when v_phone is not null then E'\nموبايل الحساب: ' || v_phone else '' end
    || E'\nكلّم التاجر وبلّغه، الطلب مستني تأكيد.'
  );
  return null;
exception when others then
  return null; -- an alert failure must never block an order or its notification
end $function$;

revoke all on function public.merchant_unreachable_owner_alert() from public, anon, authenticated;
grant execute on function public.merchant_unreachable_owner_alert() to service_role;

drop trigger if exists notifications_merchant_unreachable on public.notifications;
create trigger notifications_merchant_unreachable after insert on public.notifications
for each row execute function public.merchant_unreachable_owner_alert();
