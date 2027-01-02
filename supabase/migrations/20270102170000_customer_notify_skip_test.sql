-- 2027-01-02: a test order (is_test = true) still sent the customer his status messages,
-- so a test booking pinged a real person. Both customer-facing notifiers now skip test
-- orders only. preview_only is deliberately NOT skipped: a preview provider can still take
-- a real customer's booking, and that customer needs his confirmation.
-- The owner alert (owner_telegram_send) keeps skipping both test and preview.
-- Read-only guard; no data is changed.

create or replace function public.orders_notify_customer()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_res text;
begin
  if coalesce(new.is_test, false) then return new; end if;
  if new.customer_id is null then return new; end if;
  if new.status is not distinct from old.status then return new; end if;
  begin
    v_res := public.customer_notify(new.customer_id, public.order_customer_message(new));
    new.customer_reachable := (v_res = 'sent');
  exception when others then
    null;
  end;
  return new;
end
$function$;
-- @@
create or replace function public.whatsapp_order_notify()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_cfg public.whatsapp_config;
  v_phone text;
  v_store text;
  v_courier text;
  v_total int;
begin
  if coalesce(new.is_test, false) then return new; end if;
  select * into v_cfg from public.whatsapp_config where id = 1;
  if not coalesce(v_cfg.enabled, false) then return new; end if;
  if new.customer_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;

  select p.phone into v_phone from public.profiles p where p.id = new.customer_id;
  select p.display_name into v_store from public.providers p where p.id = new.provider_id;
  v_total := coalesce(nullif(new.payment_due_egp, 0),
                      coalesce(new.price_egp, 0) + coalesce(new.delivery_fee_egp, 0));

  if new.status = 'confirmed' then
    perform public.whatsapp_send_template(
      v_phone,
      v_cfg.tpl_order_confirmed,
      jsonb_build_array(coalesce(v_store, 'متجرك'), coalesce(new.ref, left(new.id::text, 8)), v_total::text),
      new.id);
  elsif new.status = 'out_for_delivery' then
    select p.display_name into v_courier from public.providers p where p.id = new.provider_id and p.kind = 'courier';
    perform public.whatsapp_send_template(
      v_phone,
      v_cfg.tpl_order_on_the_way,
      jsonb_build_array(coalesce(new.ref, left(new.id::text, 8)), coalesce(v_courier, 'مندوب وصلة')),
      new.id);
  end if;
  return new;
exception when others then
  return new;
end
$function$;
-- @@
create or replace function public.notify_order_change()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if coalesce(new.is_test, false) then return new; end if;
  if new.customer_id is null then return new; end if;
  if new.status is distinct from old.status then
    insert into public.notifications(user_id, kind, ref_id, info)
    select new.customer_id, 'order_status', new.id, new.status::text
    where not exists (select 1 from public.notifications n where n.user_id = new.customer_id and n.kind = 'order_status' and n.ref_id = new.id and n.info = new.status::text and n.read_at is null);
  end if;
  if new.scheduled_at is distinct from old.scheduled_at and new.scheduled_at is not null then
    insert into public.notifications(user_id, kind, ref_id)
    select new.customer_id, 'order_scheduled', new.id
    where not exists (select 1 from public.notifications n where n.user_id = new.customer_id and n.kind = 'order_scheduled' and n.ref_id = new.id and n.read_at is null);
  end if;
  return new;
end $function$;
