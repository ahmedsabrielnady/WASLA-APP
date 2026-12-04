-- A courier learns of a delivery job on Telegram within seconds, and the owner sees every delivery too.
-- Same http call the owner message already uses (pg_net, bot token from the vault). No edge function.

create or replace function public.telegram_send_to(p_chat text, p_text text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_token text; v_id bigint;
begin
  if coalesce(pg_catalog.btrim(p_text), '') = '' or coalesce(pg_catalog.btrim(p_chat), '') = '' then return null; end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then return null; end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object('chat_id', p_chat, 'text', p_text, 'disable_web_page_preview', true),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000
  ) into v_id;
  return v_id;
exception when others then
  return null; -- a failed alert must never block a delivery request
end $$;
revoke all on function public.telegram_send_to(text, text) from public, anon, authenticated;

create or replace function public.notify_delivery_dispatch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_txt text; v_fee text; r record;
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
        perform public.telegram_send_to(r.chat_id::text, 'طلب توصيل جديد' || v_txt || v_fee || E'\nافتح وصلة وشوف توصيلاتي.');
      end loop;
      perform public.owner_telegram_send('طلب توصيل جديد' || v_txt || E'\nرسوم التوصيل: ' || coalesce(new.customer_fee_egp, 0)::text || ' ج.م' || v_fee);
    else
      for r in
        select pt.chat_id from public.provider_telegram pt
        join public.providers p on p.user_id = pt.user_id
        where p.id = new.courier_id and p.kind = 'courier' and p.approved and p.active and pt.chat_id is not null
      loop
        perform public.telegram_send_to(r.chat_id::text, 'اتسند لك طلب توصيل' || v_txt || v_fee || E'\nافتح وصلة وشوف توصيلاتي.');
      end loop;
    end if;
  exception when others then
    null;
  end;
  return null;
end $$;
