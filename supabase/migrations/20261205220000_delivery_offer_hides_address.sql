-- The courier offer no longer carries the customer's street address.
-- Every approved, active courier with a chat got the full drop-off address before anyone claimed the
-- delivery, so one customer's door was broadcast to couriers who never took the job. The offer now says
-- the area and the money only; the street address and the consented phone number go to the courier who
-- actually has the delivery, in the assignment message.

create or replace function public.notify_delivery_dispatch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_txt text; v_offer text; v_fee text; v_go text; v_ph text; v_area text; r record;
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
    v_go := coalesce((select E'\nافتح توصيلاتي: ' || pg_catalog.rtrim(value, '/') || '/?view=provider' from public.app_settings where key = 'site_url' and nullif(pg_catalog.btrim(value), '') is not null), E'\nافتح وصلة وشوف توصيلاتي.');
    v_fee := case when new.courier_pay_egp is null then '' else E'\nأجرة المندوب: ' || new.courier_pay_egp::text || ' ج.م' end;
    -- The full addresses, only for the courier who has the delivery.
    v_txt := E'\nمن: ' || left(coalesce(new.pickup_address, ''), 80)
      || E'\nإلى: ' || left(coalesce(new.dropoff_address, ''), 80)
      || E'\nالمطلوب: ' || left(coalesce(new.what_to_deliver, ''), 80);
    -- What every courier sees before claiming: the area and the money, never the door.
    v_area := nullif(pg_catalog.btrim(coalesce(new.area, '')), '');
    v_offer := E'\nمن: ' || left(coalesce(new.pickup_address, ''), 40)
      || case when v_area is null then '' else E'\nالمنطقة: ' || left(v_area, 40) end
      || E'\nالمطلوب: ' || left(coalesce(new.what_to_deliver, ''), 60)
      || E'\nالعنوان والرقم بيوصلوك بعد ما تستلم الطلب.';
    if tg_op = 'INSERT' then
      for r in
        select pt.chat_id from public.provider_telegram pt
        join public.providers p on p.user_id = pt.user_id
        where p.kind = 'courier' and p.approved and p.active and pt.chat_id is not null
      loop
        perform public.telegram_send_claim(r.chat_id::text, 'طلب توصيل جديد' || v_offer || E'\nالكاش المطلوب: ' || coalesce(new.customer_fee_egp, 0)::text || ' ج.م' || v_fee || E'\nأول واحد يدوس «استلمت الطلب» بياخده.', new.ref);
      end loop;
      perform public.owner_telegram_send('طلب توصيل جديد' || v_txt || E'\nرسوم التوصيل: ' || coalesce(new.customer_fee_egp, 0)::text || ' ج.م' || v_fee);
    else
      -- The customer's contact number, only when they gave one with consent, and only to the assigned courier.
      v_ph := coalesce((select E'\nرقم للتواصل مع العميل: ' || c.phone from public.delivery_request_contacts c where c.request_id = new.id and c.consent_at is not null), '');
      for r in
        select pt.chat_id from public.provider_telegram pt
        join public.providers p on p.user_id = pt.user_id
        where p.id = new.courier_id and p.kind = 'courier' and p.approved and p.active and pt.chat_id is not null
      loop
        perform public.telegram_send_buttons(r.chat_id::text, 'اتسند لك طلب توصيل' || v_txt || v_ph || v_fee || E'\nاستلمت الطلب؟ دوس تحت، والعميل هيتعلم.', new.ref);
      end loop;
    end if;
  exception when others then
    null;
  end;
  return null;
end $$;
