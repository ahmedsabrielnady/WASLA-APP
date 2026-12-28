-- A provider or merchant alert must never reach the owner's phone when the account behind it is a
-- test one. «اطلب أي حاجة» has had that guard from the start (custom_requests_mark_test +
-- custom_requests_alert_owner). The provider alerts only checked providers.is_test, and every
-- /join signup writes is_test = false, so the guard could not fire at insert time; worse, an alert
-- queued during quiet hours was still delivered in the morning batch after the provider had been
-- marked test. Both holes are closed here. The message texts are untouched: only the send condition
-- changes, and a queued alert for a test provider is dropped rather than delayed.

create or replace function public.provider_alert_is_test(p_user uuid, p_provider uuid default null)
returns boolean
language sql
stable
security definer
set search_path to ''
as $f$
  with prov as (
    select p.id, p.is_test
      from public.providers p
     where (p_provider is not null and p.id = p_provider)
        or (p_provider is null and p.user_id = p_user)
     order by p.created_at desc
     limit 1
  )
  select (
    exists (select 1 from prov x where coalesce(x.is_test, false))
    or exists (select 1 from public.profiles pr where pr.id = p_user and pr.role in ('admin', 'staff'))
    or exists (
      select 1 from public.profiles pr
        join public.profiles a on a.role = 'admin' and a.phone is not null and a.phone = pr.phone
       where pr.id = p_user
    )
    or exists (
      select 1 from auth.users u
       where u.id = p_user
         and (u.email ilike '%@wasla.test' or u.email ilike 'prod.probe.%' or u.email ilike 'e2e.%')
    )
    or exists (
      select 1 from public.provider_telegram t
        join vault.decrypted_secrets s on s.name = 'wasla_telegram_chat_id'
       where t.user_id = p_user
         and t.chat_id is not null
         and s.decrypted_secret = t.chat_id::text
    )
  )
$f$;

revoke all on function public.provider_alert_is_test(uuid, uuid) from public, anon, authenticated;
grant execute on function public.provider_alert_is_test(uuid, uuid) to service_role;

-- The queue has to remember which provider an alert is about, so a later is_test flip can drop it.
alter table public.owner_alert_queue add column if not exists provider_id uuid;

create or replace function public.owner_provider_alert(p_text text, p_provider uuid)
returns bigint
language plpgsql
security definer
set search_path to ''
as $f$
declare v_uid uuid;
begin
  if pg_catalog.btrim(coalesce(p_text, '')) = '' then return null; end if;
  select p.user_id into v_uid from public.providers p where p.id = p_provider;
  if public.provider_alert_is_test(v_uid, p_provider) then return null; end if;
  if public.owner_quiet_hours() then
    insert into public.owner_alert_queue (body, provider_id) values (p_text, p_provider);
    return null;
  end if;
  return public.owner_telegram_send_now(p_text);
end
$f$;

revoke all on function public.owner_provider_alert(text, uuid) from public, anon, authenticated;
grant execute on function public.owner_provider_alert(text, uuid) to service_role;

-- A provider that becomes a test account drops whatever is still waiting in the night queue.
create or replace function public.provider_purge_queued_alerts()
returns trigger
language plpgsql
security definer
set search_path to ''
as $f$
begin
  if coalesce(new.is_test, false) and not coalesce(old.is_test, false) then
    delete from public.owner_alert_queue q where q.provider_id = new.id;
  end if;
  return new;
end
$f$;

drop trigger if exists providers_purge_test_alerts on public.providers;
create trigger providers_purge_test_alerts
  after update of is_test on public.providers
  for each row execute function public.provider_purge_queued_alerts();

-- The flush drops queued alerts whose provider is now a test account, or is gone. Dropped, not sent.
create or replace function public.owner_alert_flush()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $f$
declare
  r record;
  v_batch text := '';
  v_ids bigint[] := '{}';
  v_sent int := 0;
  v_msgs int := 0;
  v_text text;
begin
  delete from public.owner_alert_queue q
   where q.provider_id is not null
     and not exists (
       select 1 from public.providers p
        where p.id = q.provider_id and not coalesce(p.is_test, false)
     );

  if public.owner_quiet_hours() then
    return jsonb_build_object('sent', 0, 'queued', (select count(*) from public.owner_alert_queue), 'reason', 'quiet-hours');
  end if;

  for r in select id, body from public.owner_alert_queue order by id limit 200 loop
    if v_batch <> '' and pg_catalog.length(v_batch) + 2 + pg_catalog.length(r.body) > 3000 then
      v_text := 'تنبيهات الليل (' || coalesce(pg_catalog.array_length(v_ids, 1), 1)::text || ')' || E'\n\n' || v_batch;
      if public.owner_telegram_send_now(v_text) is null then
        return jsonb_build_object('sent', v_sent, 'messages', v_msgs,
          'queued', (select count(*) from public.owner_alert_queue), 'error', 'send-failed');
      end if;
      delete from public.owner_alert_queue where id = any(v_ids);
      v_sent := v_sent + coalesce(pg_catalog.array_length(v_ids, 1), 0);
      v_msgs := v_msgs + 1;
      v_batch := '';
      v_ids := '{}';
    end if;
    v_batch := case when v_batch = '' then r.body else v_batch || E'\n\n' || r.body end;
    v_ids := v_ids || r.id;
  end loop;

  if v_batch <> '' then
    v_text := 'تنبيهات الليل (' || coalesce(pg_catalog.array_length(v_ids, 1), 1)::text || ')' || E'\n\n' || v_batch;
    if public.owner_telegram_send_now(v_text) is null then
      return jsonb_build_object('sent', v_sent, 'messages', v_msgs,
        'queued', (select count(*) from public.owner_alert_queue), 'error', 'send-failed');
    end if;
    delete from public.owner_alert_queue where id = any(v_ids);
    v_sent := v_sent + coalesce(pg_catalog.array_length(v_ids, 1), 0);
    v_msgs := v_msgs + 1;
  end if;

  return jsonb_build_object('sent', v_sent, 'messages', v_msgs,
    'queued', (select count(*) from public.owner_alert_queue));
end
$f$;

-- The generic provider notification path (provider_signup / approved / rejected / new order).
create or replace function public.notifications_owner_telegram()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare v_text text; v_provider uuid;
begin
  if exists (select 1 from public.notifications n where n.kind = new.kind and n.ref_id = new.ref_id and n.id <> new.id and n.created_at > pg_catalog.now() - interval '2 minutes') then return new; end if;
  if new.kind = 'provider_signup' and exists (select 1 from public.providers p where p.id = new.ref_id and p.kind = 'technician') then return new; end if;
  -- The merchant cannot be reached: merchant_unreachable_owner_alert() sends the actionable line, so
  -- this generic one would only be a second buzz for the same order.
  if new.kind = 'provider_new_order' and not public.merchant_has_channel(new.user_id) then return new; end if;
  v_text := case new.kind
    when 'provider_signup' then 'طلب تاجر جديد: ' || coalesce(new.info, '')
    when 'provider_approved' then 'اتعمد: ' || coalesce(new.info, '')
    when 'provider_rejected' then 'اترفض: ' || coalesce(new.info, '')
    when 'provider_new_order' then 'طلب جديد: ' || coalesce(new.info, '')
    else null end;
  if v_text is null then return new; end if;
  if new.kind in ('provider_signup', 'provider_approved', 'provider_rejected', 'provider_new_order') then
    v_provider := case when new.kind = 'provider_new_order' then null else new.ref_id end;
    if v_provider is null then
      select p.id into v_provider from public.providers p where p.user_id = new.user_id order by p.created_at desc limit 1;
    end if;
    perform public.owner_provider_alert(v_text, v_provider);
    return new;
  end if;
  perform public.owner_telegram_send(v_text);
  return new;
end $function$;

revoke all on function public.notifications_owner_telegram() from public, anon, authenticated;
grant execute on function public.notifications_owner_telegram() to service_role;

-- The join-request alert (the one that reached the owner this morning).
create or replace function public.provider_apply_alert_owner()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if new.approved or new.is_test or public.provider_alert_is_test(new.user_id, new.id) then
    return new;
  end if;
  perform public.owner_provider_alert(
    'طلب انضمام مقدم خدمة جديد' || E'\n'
    || 'الاسم: ' || coalesce(new.display_name, '') || E'\n'
    || 'التخصص: ' || coalesce(nullif(new.specialty, ''), 'مش مكتوب') || E'\n'
    || 'المنطقة: ' || coalesce(nullif(new.area, ''), 'مش مكتوبة') || E'\n'
    || 'السعر المقترح: ' || coalesce(new.proposed_price_egp::text, 'مش محدد') || ' ج.م',
    new.id
  );
  return new;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'provider-apply-alert', sqlerrm);
  return new;
end $function$;
