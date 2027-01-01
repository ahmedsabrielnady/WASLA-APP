-- 2027-01-01: channel_health_check counted test traffic (fake chat ids and
-- placeholder targets) as a real delivery failure and flipped the platform
-- health row to failed. This adds one explicit predicate for test targets and
-- applies it to the four counters that look at send/failure traffic.
-- Read-only predicate; no data is changed.

create or replace function public.is_test_channel_target(p_target text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $fn$
  select case
    when p_target is null or p_target = '' then false
    -- known hand-typed test chat ids
    when p_target in ('999999999', '9999999999', '123456789', '1234567890',
                      '000000000', '0000000000', '111111111', '1111111111') then true
    -- repeated-digit chat ids such as 999999999
    when p_target ~ '^([0-9])\1{5,}$' then true
    -- placeholder uuids such as 33333333-3333-4333-8333-333333333333
    when p_target ~ '^([0-9a-f])\1{3}-' then true
    -- a real user id that belongs to a test provider or a @wasla.test account
    when p_target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      exists (select 1
                from public.providers p
                join auth.users u on u.id = p.user_id
               where u.id::text = p_target
                 and (p.is_test or u.email ilike '%@wasla.test'))
      or exists (select 1
                   from auth.users u
                  where u.id::text = p_target
                    and u.email ilike '%@wasla.test')
    else false
  end
$fn$;

create or replace function public.channel_health_check()
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_token text; v_chat text; v_ok boolean; v_detail text; v_bad int; v_last text;
  v_fail int; v_pending int; v_linked int; v_last_send timestamptz; v_need int; v_reach int; v_gap int; v_names text; v_prev_ok boolean;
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
  select count(*) into v_fail from public.channel_send_failures
   where created_at > now() - interval '24 hours'
     and not public.is_test_channel_target(target);
  select count(*) into v_pending from public.channel_sends
   where resolved_at is null and created_at < now() - interval '10 minutes'
     and not public.is_test_channel_target(target);
  select count(*) into v_bad from public.channel_sends
   where ok is false and created_at > now() - interval '24 hours'
     and not public.is_test_channel_target(target);
  select error into v_last from public.channel_sends
   where ok is false and created_at > now() - interval '24 hours'
     and not public.is_test_channel_target(target)
   order by created_at desc limit 1;
  select count(*) into v_linked from public.provider_telegram;
  select max(created_at) into v_last_send from public.channel_sends where coalesce(ok, false);
  select h.ok into v_prev_ok from public.platform_health_checks h order by h.ran_at desc limit 1;
  select count(*) into v_need
    from public.providers p
   where p.kind = 'merchant' and p.approved and p.active and not p.is_test
     and exists (select 1 from public.products pr where pr.merchant_id = p.id and pr.active and pr.stock > 0);
  select count(*) into v_reach
    from public.providers p
   where p.kind = 'merchant' and p.approved and p.active and not p.is_test
     and exists (select 1 from public.products pr where pr.merchant_id = p.id and pr.active and pr.stock > 0)
     and exists (select 1 from public.provider_telegram pt where pt.user_id = p.user_id and pt.chat_id is not null);
  v_gap := greatest(coalesce(v_need, 0) - coalesce(v_reach, 0), 0);
  select string_agg(p.display_name, '، ') into v_names
    from public.providers p
   where p.kind = 'merchant' and p.approved and p.active and not p.is_test
     and exists (select 1 from public.products pr where pr.merchant_id = p.id and pr.active and pr.stock > 0)
     and not exists (select 1 from public.provider_telegram pt where pt.user_id = p.user_id and pt.chat_id is not null);
  if coalesce(v_token, '') = '' or coalesce(v_chat, '') = '' then
    v_ok := false;
    v_detail := 'توكن البوت أو شات المالك مش موجود في الخزنة، ومفيش رسالة بتخرج من المنصة.';
  elsif coalesce(v_bad, 0) > 0 then
    v_ok := false;
    v_detail := 'تليجرام رفض ' || v_bad::text || ' رسالة في آخر 24 ساعة. آخر رد: ' || left(coalesce(v_last, ''), 160);
  elsif coalesce(v_need, 0) = 0 then
    v_ok := true;
    v_detail := 'مفيش تاجر حقيقي عنده أصناف شغالة، فمفيش حد المفروض يوصله تنبيه (idle).'
      || case when v_last_send is null then ' ومفيش أي رسالة اتبعتت من المنصة لحد الآن.'
              else ' آخر رسالة اتبعتت من ' || round(extract(epoch from (now() - v_last_send)) / 3600)::text || ' ساعة.' end;
  elsif v_gap > 0 then
    v_ok := false;
    v_detail := v_gap::text || ' تاجر معتمد عنده أصناف شغالة ومفيش قناة توصله تنبيه طلب: ' || coalesce(v_names, '') || '. '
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
  if not v_ok and v_prev_ok is distinct from false then
    insert into public.notifications (user_id, kind, ref_id, info)
    select p.id, 'channel_health', null, left('قناة التنبيه واقعة', 40)
      from public.profiles p where p.role in ('admin','staff');
  end if;
  return jsonb_build_object('ok', v_ok, 'detail', v_detail, 'need', v_need, 'reachable', v_reach, 'notified', (not v_ok and v_prev_ok is distinct from false));
end $function$;
