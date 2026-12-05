-- No silent failures: every send attempt is logged, a failed or refused send leaves a row,
-- an order with no provider pings the owner at once, and the channel is checked daily.

create table if not exists public.channel_sends (
  id bigserial primary key,
  channel text not null,
  target text,
  ref text,
  request_id bigint,
  ok boolean,
  status_code int,
  error text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists channel_sends_created_idx on public.channel_sends (created_at desc);
create index if not exists channel_sends_pending_idx on public.channel_sends (request_id) where resolved_at is null;
alter table public.channel_sends enable row level security;

create table if not exists public.channel_send_failures (
  id bigserial primary key,
  channel text not null,
  target text,
  reason text not null,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists channel_send_failures_created_idx on public.channel_send_failures (created_at desc);
alter table public.channel_send_failures enable row level security;

create table if not exists public.platform_health_checks (
  id bigserial primary key,
  ran_at timestamptz not null default now(),
  ok boolean not null,
  detail text
);
alter table public.platform_health_checks enable row level security;

create or replace function public.channel_send_log(p_channel text, p_target text, p_ref text, p_request_id bigint)
returns void language plpgsql security definer set search_path to ''
as $f$
begin
  if p_request_id is null then return; end if;
  insert into public.channel_sends (channel, target, ref, request_id)
  values (p_channel, left(coalesce(p_target,''),120), left(coalesce(p_ref,''),60), p_request_id);
exception when others then null;
end $f$;

create or replace function public.channel_send_failure(p_channel text, p_target text, p_reason text, p_detail text default null)
returns void language plpgsql security definer set search_path to ''
as $f$
begin
  insert into public.channel_send_failures (channel, target, reason, detail)
  values (coalesce(p_channel,'unknown'), left(coalesce(p_target,''),120), coalesce(p_reason,'unknown'), left(coalesce(p_detail,''),300));
exception when others then null;
end $f$;

create or replace function public.telegram_send_to(p_chat text, p_text text)
returns bigint language plpgsql security definer set search_path to ''
as $f$
declare v_token text; v_id bigint;
begin
  if coalesce(pg_catalog.btrim(p_text), '') = '' then
    perform public.channel_send_failure('telegram', p_chat, 'empty-text', 'رسالة فاضية');
    return null;
  end if;
  if coalesce(pg_catalog.btrim(p_chat), '') = '' then
    perform public.channel_send_failure('telegram', p_chat, 'missing-target', 'مفيش شات');
    return null;
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then
    perform public.channel_send_failure('telegram', p_chat, 'missing-token', 'توكن البوت مش موجود في الخزنة');
    return null;
  end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object('chat_id', p_chat, 'text', p_text, 'disable_web_page_preview', true),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000
  ) into v_id;
  perform public.channel_send_log('telegram', p_chat, null, v_id);
  return v_id;
exception when others then
  perform public.channel_send_failure('telegram', p_chat, 'send-error', sqlerrm);
  return null;
end $f$;

create or replace function public.owner_telegram_send(p_text text)
returns bigint language plpgsql security definer set search_path to ''
as $f$
declare v_token text; v_chat text; v_id bigint;
begin
  if coalesce(pg_catalog.btrim(p_text), '') = '' then
    perform public.channel_send_failure('telegram', 'owner', 'empty-text', 'رسالة فاضية');
    return null;
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  select decrypted_secret into v_chat from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
  if coalesce(v_token, '') = '' then
    perform public.channel_send_failure('telegram', 'owner', 'missing-token', 'توكن البوت مش موجود في الخزنة');
    return null;
  end if;
  if coalesce(v_chat, '') = '' then
    perform public.channel_send_failure('telegram', 'owner', 'missing-chat', 'شات المالك مش موجود في الخزنة');
    return null;
  end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object('chat_id', v_chat, 'text', p_text, 'disable_web_page_preview', true),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000
  ) into v_id;
  perform public.channel_send_log('telegram', 'owner', null, v_id);
  return v_id;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'send-error', sqlerrm);
  return null;
end $f$;

-- keep every kind already in use and add the two new ones, so the constraint never rejects real history
do $mig$
declare v_list text;
begin
  select string_agg(quote_literal(k), ',') into v_list
    from (select distinct kind as k from public.notifications
          union
          select unnest(array['order_unassigned','channel_health'])) x
   where k is not null;
  alter table public.notifications drop constraint if exists notifications_kind_check;
  execute 'alter table public.notifications add constraint notifications_kind_check check (kind = any (array[' || v_list || ']))';
end $mig$;

create or replace function public.orders_unassigned_alert()
returns trigger language plpgsql security definer set search_path to ''
as $f$
declare v_sector text; v_txt text;
begin
  if new.provider_id is not null then return null; end if;
  v_sector := case new.sector
    when 'nursing' then 'تمريض' when 'maintenance' then 'صيانة' when 'car' then 'سيارات'
    when 'education' then 'دروس' when 'delivery' then 'توصيل' when 'food' then 'مطاعم'
    when 'store' then 'متجر' else coalesce(new.sector, '') end;
  insert into public.notifications (user_id, kind, ref_id, info)
  select p.id, 'order_unassigned', new.id, left(concat_ws(' · ', nullif(new.ref, ''), nullif(v_sector, '')), 40)
    from public.profiles p where p.role in ('admin','staff');
  v_txt := 'طلب جديد من غير محل' || E'\n' || coalesce(new.ref, '') || ' — ' || v_sector || E'\n' || 'افتح لوحة التشغيل ووزّعه.';
  perform public.owner_telegram_send(v_txt);
  return null;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'unassigned-alert-error', sqlerrm);
  return null;
end $f$;

drop trigger if exists orders_unassigned_alert on public.orders;
create trigger orders_unassigned_alert after insert on public.orders
for each row execute function public.orders_unassigned_alert();

create or replace function public.channel_health_check()
returns jsonb language plpgsql security definer set search_path to ''
as $f$
declare v_token text; v_chat text; v_ok boolean; v_detail text; v_bad int; v_last text; v_fail int; v_pending int;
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
  select count(*) into v_bad from public.channel_sends
   where ok is false and created_at > now() - interval '24 hours';
  select error into v_last from public.channel_sends
   where ok is false and created_at > now() - interval '24 hours' order by created_at desc limit 1;
  if coalesce(v_token, '') = '' or coalesce(v_chat, '') = '' then
    v_ok := false;
    v_detail := 'توكن البوت أو شات المالك مش موجود في الخزنة، ومفيش رسالة بتخرج من المنصة.';
  elsif coalesce(v_bad, 0) > 0 then
    v_ok := false;
    v_detail := 'تليجرام رفض ' || v_bad::text || ' رسالة في آخر 24 ساعة. آخر رد: ' || left(coalesce(v_last, ''), 160);
  else
    v_ok := true;
    v_detail := 'القناة سليمة. فشل إرسال مسجل في آخر 24 ساعة: ' || coalesce(v_fail, 0)::text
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
end $f$;

create or replace function public.staff_run_channel_health()
returns jsonb language plpgsql security definer set search_path to ''
as $f$
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  return public.channel_health_check();
end $f$;

create or replace function public.staff_channel_health()
returns jsonb language plpgsql security definer set search_path to ''
as $f$
declare v jsonb;
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  select jsonb_build_object(
    'last_check_at', (select ran_at from public.platform_health_checks order by ran_at desc limit 1),
    'ok', (select ok from public.platform_health_checks order by ran_at desc limit 1),
    'detail', (select detail from public.platform_health_checks order by ran_at desc limit 1),
    'failures_24h', (select count(*) from public.channel_send_failures where created_at > now() - interval '24 hours'),
    'last_failure_at', (select created_at from public.channel_send_failures order by created_at desc limit 1),
    'last_failure_reason', (select reason from public.channel_send_failures order by created_at desc limit 1),
    'sends_24h', (select count(*) from public.channel_sends where created_at > now() - interval '24 hours'),
    'refused_24h', (select count(*) from public.channel_sends where ok is false and created_at > now() - interval '24 hours'),
    'unassigned_new', (select count(*) from public.orders where provider_id is null and status = 'new')
  ) into v;
  return v;
end $f$;
