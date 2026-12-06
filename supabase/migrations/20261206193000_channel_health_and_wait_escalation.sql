-- Three launch gates found by the ops-console audit (2026-12-06):
--   1. Merchant Telegram linking runs on the bot webhook on PROD
--      (https://<ref>.supabase.co/functions/v1/telegram-hook, allowed updates: message + callback_query).
--      Polling cannot run while that webhook is registered: getUpdates answers
--      409 "can't use getUpdates method while webhook is active". An earlier attempt to schedule
--      telegram_poll_tick every minute was unscheduled for that reason; the webhook stays the path.
--   2. channel_health_check() called the channel healthy while zero merchants were linked and zero
--      messages had ever been sent. It now says that plainly instead of showing green.
--   3. order_wait_alert_sweep() told the owner once, 30 minutes in, and then went quiet forever.
--      It now repeats every 6 hours while an order is still waiting. The repeat applies to orders
--      created after this deploy so existing rows are not re-alerted retroactively.

-- No telegram-poll cron: the webhook owns getUpdates on this project.

create or replace function public.channel_health_check()
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  v_token text; v_chat text; v_ok boolean; v_detail text; v_bad int; v_last text;
  v_fail int; v_pending int; v_linked int; v_last_send timestamptz;
begin
  update public.channel_sends s
     set ok = (r.status_code = 200 and coalesce(r.content, '') not like '%"ok":false%'),
         status_code = r.status_code,
         error = nullif(r.content, ''),
         resolved_at = now()
    from net._http_response r
   where r.id = s.request_id and s.resolved_at is null and s.created_at > now() - interval '3 days';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  select decrypted_secret into v_chat from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
  select count(*) into v_fail from public.channel_send_failures where created_at > now() - interval '24 hours';
  select count(*) into v_pending from public.channel_sends where resolved_at is null and created_at < now() - interval '10 minutes';
  select count(*) into v_bad from public.channel_sends where ok is false and created_at > now() - interval '24 hours';
  select error into v_last from public.channel_sends where ok is false and created_at > now() - interval '24 hours' order by created_at desc limit 1;
  select count(*) into v_linked from public.provider_telegram;
  select max(created_at) into v_last_send from public.channel_sends where coalesce(ok, false);
  if coalesce(v_token, '') = '' or coalesce(v_chat, '') = '' then
    v_ok := false;
    v_detail := 'توكن البوت أو شات المالك مش موجود في الخزنة، ومفيش رسالة بتخرج من المنصة.';
  elsif coalesce(v_bad, 0) > 0 then
    v_ok := false;
    v_detail := 'تليجرام رفض ' || v_bad::text || ' رسالة في آخر 24 ساعة. آخر رد: ' || left(coalesce(v_last, ''), 160);
  elsif coalesce(v_linked, 0) = 0 then
    v_ok := false;
    v_detail := 'مفيش تاجر مربوط بتليجرام (0)، فمفيش تاجر بيوصله تنبيه طلب. '
      || case when v_last_send is null then 'ومفيش أي رسالة اتبعتت من المنصة لحد الآن.'
              else 'آخر رسالة اتبعتت من ' || round(extract(epoch from (now() - v_last_send)) / 3600)::text || ' ساعة (قناة المالك).' end;
  else
    v_ok := true;
    v_detail := 'القناة سليمة. تجار مربوطين: ' || coalesce(v_linked, 0)::text
      || ' · ' || case when v_last_send is null then 'مفيش رسالة اتبعتت لحد الآن'
                       else 'آخر إرسال من ' || round(extract(epoch from (now() - v_last_send)) / 3600)::text || ' ساعة' end
      || ' · فشل في آخر 24 ساعة: ' || coalesce(v_fail, 0)::text
      || case when coalesce(v_pending, 0) > 0 then ' · رسايل من غير رد: ' || v_pending::text else '' end;
  end if;
  insert into public.platform_health_checks (ok, detail) values (v_ok, v_detail);
  delete from public.platform_health_checks where ran_at < now() - interval '60 days';
  delete from public.channel_sends where created_at < now() - interval '30 days';
  delete from public.channel_send_failures where created_at < now() - interval '30 days';
  if not v_ok then
    insert into public.notifications (user_id, kind, ref_id, info)
    select p.id, 'channel_health', null, left('قناة التنبيه واقعة', 40)
      from public.profiles p where p.role in ('admin','staff');
  end if;
  return jsonb_build_object('ok', v_ok, 'detail', v_detail);
end $function$;

create or replace function public.order_wait_alert_sweep()
returns integer language plpgsql security definer set search_path to '' as $function$
declare r record; n int := 0; v_text text;
begin
  for r in
    select o.id, o.ref, o.sector, o.created_at
      from public.orders o
     where o.status = 'new'
       and o.created_at < now() - interval '30 minutes'
       and (
         o.wait_alerted_at is null
         or (o.created_at > timestamptz '2026-12-06 16:00:00+00'
             and o.wait_alerted_at < now() - interval '6 hours')
       )
     order by o.created_at
     limit 50
  loop
    v_text := 'طلب مستني رد' || E'\n' || coalesce(r.ref, '') || ' — ' || coalesce(r.sector, '') || E'\n'
      || 'مستني من ' || round(extract(epoch from (now() - r.created_at)) / 60)::text || ' دقيقة. افتح لوحة التشغيل ورد عليه.';
    begin
      perform public.owner_telegram_send(v_text);
    exception when others then
      null;
    end;
    insert into public.notifications (user_id, kind, ref_id, info)
    select p.id, 'order_waiting', r.id, null
      from public.profiles p
     where p.role in ('admin','staff');
    update public.orders set wait_alerted_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $function$;
