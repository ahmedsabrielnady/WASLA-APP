-- The provider's Telegram message said nothing about a voice note: he read «طلب جديد» and only found out
-- he had to listen after opening the app. A recording is the one thing that changes what he does next,
-- so the message says it. Only a yes/no leaves the database; the recording itself never touches Telegram.
-- Nursing joins the service branch too: it is a home visit with a 5-minute clock and an address, not a product.
create or replace function public.notify_telegram_alert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_chat bigint; v_ref text; v_name text; v_price numeric; v_qty int; v_pid int; v_item int; v_sector text;
 v_area text; v_go text; v_txt text; v_owner text; v_store text; v_voice text; v_voice_line text;
begin
 if new.kind <> 'provider_new_order' then return null; end if;
 begin
 select chat_id into v_chat from public.provider_telegram where user_id = new.user_id and chat_id is not null;
 if v_chat is null then return null; end if;
 select o.ref, nullif(o.product_name, ''), o.price_egp, o.quantity, o.product_id, o.item_id, o.sector,
 nullif(pg_catalog.btrim(coalesce(o.address, '')), ''), nullif(pg_catalog.btrim(coalesce(o.need_audio_path, '')), '')
 into v_ref, v_name, v_price, v_qty, v_pid, v_item, v_sector, v_area, v_voice
 from public.orders o where o.id = new.ref_id;
 if v_name is null and v_pid is not null then select p.name into v_name from public.products p where p.id = v_pid; end if;
 if v_name is null and v_item is not null then select s.name into v_name from public.service_items s where s.id = v_item; end if;
 v_voice_line := case when v_voice is not null then E'\nالعميل سجّل احتياجه بصوته.' else '' end;
 v_go := coalesce((select E'\nافتح وصلة وأكد الطلب: ' || pg_catalog.rtrim(value, '/') || '/?view=provider' from public.app_settings where key = 'site_url' and nullif(pg_catalog.btrim(value), '') is not null), E'\nافتح وصلة وأكد الطلب.');
 if v_sector in ('maintenance', 'car', 'nursing') then
 v_txt := 'طلب خدمة جديد محتاج تأكيد'
 || case when v_name is not null then E'\nالخدمة: ' || left(v_name, 80) else '' end
 || case when v_area is not null then E'\nالعنوان: ' || left(v_area, 80) else '' end
 || case when v_price is not null then E'\nالسعر: ' || v_price::text || ' ج.م' else E'\nالسعر: يتحدد بالاتفاق' end
 || v_voice_line
 || case when v_ref is not null then E'\nرقم الطلب: ' || v_ref else '' end
 || E'\nعندك ٥ دقايق تقبل الطلب، وبعدها بيتحول لفني تاني.' || v_go;
 else
 v_txt := 'طلب جديد محتاج تأكيد'
 || case when v_name is not null then E'\nالمنتج: ' || left(v_name, 80) || case when coalesce(v_qty, 1) > 1 then ' × ' || v_qty::text else '' end else '' end
 || case when v_price is not null then E'\nالسعر: ' || v_price::text || ' ج.م' else '' end
 || v_voice_line
 || case when v_ref is not null then E'\nرقم الطلب: ' || v_ref else '' end
 || v_go;
 end if;
 -- When the linked chat is the owner's own chat, say so: the order did not reach the merchant.
 select decrypted_secret into v_owner from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
 if v_owner is not null and v_owner = v_chat::text then
 select p.display_name into v_store from public.providers p where p.user_id = new.user_id order by p.created_at desc limit 1;
 v_txt := 'تنبيه: ده طلب لمتجر ' || coalesce(v_store, 'تاجر') || ' وراح لشاتك إنت مش للتاجر. بلّغه.' || E'\n\n' || v_txt;
 end if;
 perform public.telegram_send_to(v_chat::text, v_txt);
 exception when others then
 null; -- an alert failure must never block an order or its notification
 end;
 return null;
end $$;

-- A trigger function: the trigger fires it, nobody calls it.
revoke all on function public.notify_telegram_alert() from public, anon, authenticated;
