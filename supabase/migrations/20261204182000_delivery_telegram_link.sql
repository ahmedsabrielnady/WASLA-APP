-- Courier Telegram message: a tappable link to the courier's screen, read from settings (app_settings.site_url).
-- The customer's phone is not in a delivery request and no consent covers sharing it with couriers, so it is not sent.

create or replace function public.notify_delivery_dispatch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_txt text; v_fee text; v_go text; r record;
begin
  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, kind, ref_id) select id, 'delivery_new', new.id from public.profiles where role = 'admin';
  elsif new.courier_id is not null and new.courier_id is distinct from old.courier_id then
    insert into public.notifications(user_id, kind, ref_id) select user_id, 'delivery_assigned', new.id from public.providers where id = new.courier_id and user_id is not null;
  else
    return null;
  end if;

  -- Telegram is best effort: a failed alert must never block a delivery request or its notification rows.
  begin
    -- The courier's screen link comes from settings (app_settings.site_url); with no setting the message just names the screen.
    v_go := coalesce((select E'\nافتح توصيلاتي: ' || pg_catalog.rtrim(value, '/') || '/?view=provider' from public.app_settings where key = 'site_url' and nullif(pg_catalog.btrim(value), '') is not null), E'\nافتح وصلة وشوف توصيلاتي.');
    v_fee := case when new.courier_pay_egp is null then '' else E'\nأجرة المندوب: ' || new.courier_pay_egp::text || ' ج.م' end;
    v_txt := E'\nمن: ' || left(coalesce(new.pickup_address, ''), 80)
      || E'\nإلى: ' || left(coalesce(new.dropoff_address, ''), 80)
      || E'\nالمطلوب: ' || left(coalesce(new.what_to_deliver, ''), 80);
    if tg_op = 'INSERT' then
      for r in
        select pt.chat_id from public.provider_telegram pt
        join public.providers p on p.user_id = pt.user_id
        where p.kind = 'courier' and p.approved and p.active and pt.chat_id is not null
      loop
        perform public.telegram_send_to(r.chat_id::text, 'طلب توصيل جديد' || v_txt || v_fee || v_go);
      end loop;
      perform public.owner_telegram_send('طلب توصيل جديد' || v_txt || E'\nرسوم التوصيل: ' || coalesce(new.customer_fee_egp, 0)::text || ' ج.م' || v_fee);
    else
      for r in
        select pt.chat_id from public.provider_telegram pt
        join public.providers p on p.user_id = pt.user_id
        where p.id = new.courier_id and p.kind = 'courier' and p.approved and p.active and pt.chat_id is not null
      loop
        perform public.telegram_send_to(r.chat_id::text, 'اتسند لك طلب توصيل' || v_txt || v_fee || v_go);
      end loop;
    end if;
  exception when others then
    null;
  end;
  return null;
end $$;
