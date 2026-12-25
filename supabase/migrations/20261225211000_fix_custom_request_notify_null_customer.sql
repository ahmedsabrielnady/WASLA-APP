-- Fix: custom_request_notify_customer raised a not-null violation for every request with no
-- customer profile (all Telegram and WhatsApp "اطلب أي حاجة" traffic), so those requests could
-- never be created. The trigger wrote notifications.user_id = new.customer_id, which is null for
-- non-web channels (intake_turn inserts customer_id = null by design).
-- Repro (before the fix): insert a custom_requests row with customer_id null -> 23502 on notifications.

begin;

create or replace function public.custom_request_notify_customer()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare v_kind text; v_info text;
begin
  -- Non-web channels have no profile yet; the Telegram/WhatsApp reply is the customer's notification.
  if new.customer_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  v_kind := 'custom_' || new.status;
  v_info := case when new.status = 'quoted'
    then new.ref || ' · ' || coalesce(new.price_egp, 0)::text || ' ج.م + توصيل ' || coalesce(new.delivery_fee_egp, 0)::text
    else new.ref end;
  insert into public.notifications (user_id, kind, ref_id, info)
  values (new.customer_id, v_kind, new.id, left(v_info, 40));
  return new;
end $function$;

commit;
