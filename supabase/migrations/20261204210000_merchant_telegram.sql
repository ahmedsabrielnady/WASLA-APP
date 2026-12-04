-- Merchant Telegram alert for a new store order. A merchant links their Telegram once (sends the word تاجر to the bot);
-- from then on the order alert that already lands in the app bell also goes to their chat, from the database itself.
-- The bell notification is untouched. A failed or slow Telegram call can never block the order or the bell row:
-- the send is best effort inside its own exception block, and this trigger runs after the notification row exists.
create or replace function public.notify_telegram_alert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_chat bigint; v_ref text; v_name text; v_price numeric; v_qty int; v_pid int; v_go text; v_txt text;
begin
  if new.kind <> 'provider_new_order' then return null; end if;
  begin
    select chat_id into v_chat from public.provider_telegram where user_id = new.user_id and chat_id is not null;
    if v_chat is null then return null; end if;
    select o.ref, nullif(o.product_name, ''), o.price_egp, o.quantity, o.product_id into v_ref, v_name, v_price, v_qty, v_pid from public.orders o where o.id = new.ref_id;
    if v_name is null and v_pid is not null then select p.name into v_name from public.products p where p.id = v_pid; end if;
    v_go := coalesce((select E'\nافتح وصلة وأكد الطلب: ' || pg_catalog.rtrim(value, '/') || '/?view=provider' from public.app_settings where key = 'site_url' and nullif(pg_catalog.btrim(value), '') is not null), E'\nافتح وصلة وأكد الطلب.');
    v_txt := 'طلب جديد محتاج تأكيد'
      || case when v_name is not null then E'\nالمنتج: ' || left(v_name, 80) || case when coalesce(v_qty, 1) > 1 then ' × ' || v_qty::text else '' end else '' end
      || case when v_price is not null then E'\nالسعر: ' || v_price::text || ' ج.م' else '' end
      || case when v_ref is not null then E'\nرقم الطلب: ' || v_ref else '' end
      || v_go;
    perform public.telegram_send_to(v_chat::text, v_txt);
  exception when others then
    null; -- an alert failure must never block an order or its notification
  end;
  return null;
end $$;
