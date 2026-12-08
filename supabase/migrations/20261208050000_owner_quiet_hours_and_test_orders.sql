-- Two things the owner asked for after a test order woke him at 4:38 in the morning:
--
-- 1. QUIET HOURS. Nothing that is only for the owner may arrive between 23:00 and 09:00 Cairo.
--    It is queued instead and delivered as one combined message at 09:00. This is enforced inside
--    owner_telegram_send(), the one funnel every owner alert already goes through (stalled orders,
--    new tickets, unassigned orders, provider applications, custom requests, channel health), so a
--    new alert added later inherits it without knowing about it. Customer and merchant messages go
--    through telegram_send_to()/WhatsApp and are untouched: someone ordering at 2am is awake.
--
-- 2. TEST ORDERS NEVER NUDGE. orders.is_test marks an order as the owner's own test. The stall sweep
--    and the unassigned-order alert skip those rows entirely, so no nudge, no in-app notice and no
--    repeat. An order placed from an admin or staff account is marked automatically on insert.

-- ---------- test orders ----------

alter table public.orders add column if not exists is_test boolean not null default false;

create or replace function public.order_flag_test_account()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare v_role text;
begin
  if new.is_test then return new; end if;
  select p.role into v_role from public.profiles p where p.id = new.customer_id;
  if v_role in ('admin', 'staff') then
    new.is_test := true;
  end if;
  return new;
end $function$;

revoke all on function public.order_flag_test_account() from public, anon, authenticated;

drop trigger if exists orders_flag_test_account on public.orders;
create trigger orders_flag_test_account before insert on public.orders
for each row execute function public.order_flag_test_account();

-- The owner's own test order, the one that rang at 4:38. Its customer account is a plain 'customer'
-- account, so the trigger above could not catch it; the flag is set by hand, by ref, once.
update public.orders set is_test = true where ref = 'OR-C279780F' and not is_test;

-- ---------- quiet hours ----------

create table if not exists public.owner_alert_queue (
  id bigserial primary key,
  body text not null,
  created_at timestamptz not null default now()
);

alter table public.owner_alert_queue enable row level security;
revoke all on table public.owner_alert_queue from public;
revoke all on table public.owner_alert_queue from anon;
revoke all on table public.owner_alert_queue from authenticated;

create or replace function public.owner_quiet_hours(p_at timestamptz default now())
returns boolean language sql stable set search_path to '' as $function$
  select pg_catalog.date_part('hour', pg_catalog.timezone('Africa/Cairo', coalesce(p_at, now()))) >= 23
      or pg_catalog.date_part('hour', pg_catalog.timezone('Africa/Cairo', coalesce(p_at, now()))) < 9
$function$;

revoke all on function public.owner_quiet_hours(timestamptz) from public, anon, authenticated;

-- The sender itself keeps its body under a new name, and the old name becomes the gate. Everything
-- that already calls owner_telegram_send() now queues overnight without changing a line.
do $do$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'owner_telegram_send')
     and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname = 'public' and p.proname = 'owner_telegram_send_now') then
    alter function public.owner_telegram_send(text) rename to owner_telegram_send_now;
  end if;
end $do$;

revoke all on function public.owner_telegram_send_now(text) from public, anon, authenticated;
grant execute on function public.owner_telegram_send_now(text) to service_role;

create or replace function public.owner_telegram_send(p_text text)
returns bigint language plpgsql security definer set search_path to '' as $function$
begin
  -- An empty body is not a notification; let the sender log the failure it already knows how to log.
  if pg_catalog.btrim(coalesce(p_text, '')) = '' then
    return public.owner_telegram_send_now(p_text);
  end if;
  if public.owner_quiet_hours() then
    insert into public.owner_alert_queue (body) values (p_text);
    return null;
  end if;
  return public.owner_telegram_send_now(p_text);
end $function$;

-- A customer account must never be able to ring the owner's phone: this project grants EXECUTE on
-- new functions to authenticated by default, so the gate is closed by name, not by relying on that.
revoke all on function public.owner_telegram_send(text) from public, anon, authenticated;
grant execute on function public.owner_telegram_send(text) to service_role;

-- One combined message when the night is over. Anything still queued during the day (a failed 09:00
-- send, a queue left behind by a restart) is delivered on the next tick, never before 09:00.
create or replace function public.owner_alert_flush()
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  r record;
  v_batch text := '';
  v_ids bigint[] := '{}';
  v_sent int := 0;
  v_msgs int := 0;
  v_text text;
begin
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
end $function$;

revoke all on function public.owner_alert_flush() from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from cron.job where jobname = 'owner-alert-flush') then
    perform cron.unschedule('owner-alert-flush');
  end if;
end $do$;

select cron.schedule('owner-alert-flush', '*/5 * * * *', 'select public.owner_alert_flush()');

-- ---------- the stall sweep stops talking about test orders ----------

create or replace function public.order_stall_sweep() returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare
  r record;
  v_merchant text;
  v_linked boolean;
  v_mins int;
  v_hours int;
  v_wa text;
  v_text text;
  v_first int := 0;
  v_stalled int := 0;
  v_repeat int := 0;
begin
  for r in
    select o.id, o.ref, o.sector, o.created_at, o.price_egp, o.provider_id,
           o.owner_alert_10_at, o.stall_alert_30_at, o.wait_alerted_at
      from public.orders o
     where o.status = 'new'
       and not coalesce(o.is_test, false)
       and o.created_at < now() - interval '10 minutes'
       -- Only orders that still owe a message: otherwise fifty already-alerted orders would fill
       -- the batch and a newly stalled order would wait behind them.
       and (
         o.owner_alert_10_at is null
         or (o.stall_alert_30_at is null and o.created_at < now() - interval '30 minutes')
         or o.wait_alerted_at is null
         or o.wait_alerted_at < now() - interval '6 hours'
       )
     order by o.created_at
     limit 50
  loop
    select p.display_name,
           exists (select 1 from public.provider_telegram t
                    where t.user_id = p.user_id and t.chat_id is not null)
      into v_merchant, v_linked
      from public.providers p where p.id = r.provider_id;
    v_linked := coalesce(v_linked, false);
    v_mins := round(extract(epoch from (now() - r.created_at)) / 60);
    v_hours := greatest(1, round(v_mins / 60.0));
    -- One tap for the owner: the merchant's own WhatsApp, with the ref already written.
    v_wa := public.provider_whatsapp_link(r.provider_id,
             '%D8%A3%D9%87%D9%84%D8%A7%D9%8B%D8%8C%20%D8%A8%D8%AE%D8%B5%D9%88%D8%B5%20%D8%A7%D9%84%D8%B7%D9%84%D8%A8%20' || coalesce(r.ref, '') || '%20%E2%80%94%20%D9%85%D8%AD%D8%AA%D8%A7%D8%AC%20%D8%AA%D8%A3%D9%83%D9%8A%D8%AF%20%D8%AD%D8%B6%D8%B1%D8%AA%D9%83');

    if r.owner_alert_10_at is null then
      v_text := public.order_stall_message('first', r.ref, v_merchant, r.sector, r.price_egp, v_mins, v_linked, v_wa);
      begin
        perform public.owner_telegram_send(v_text);
      exception when others then null;
      end;
      insert into public.notifications (user_id, kind, ref_id, info)
      select p.id, 'order_waiting', r.id, left(concat_ws(' · ', nullif(r.ref, ''), 'مستني ' || public.human_duration(v_mins)), 40)
        from public.profiles p
       where p.role in ('admin', 'staff');
      update public.orders
         set owner_alert_10_at = now(),
             wait_alerted_at = coalesce(wait_alerted_at, now())
       where id = r.id;
      v_first := v_first + 1;

    elsif r.stall_alert_30_at is null and v_mins >= 30 then
      v_text := public.order_stall_message('stalled', r.ref, v_merchant, r.sector, r.price_egp, v_mins, v_linked, v_wa);
      begin
        perform public.owner_telegram_send(v_text);
      exception when others then null;
      end;
      insert into public.notifications (user_id, kind, ref_id, info)
      select p.id, 'order_waiting', r.id, left(concat_ws(' · ', nullif(r.ref, ''), 'واقف ' || public.human_duration(v_mins)), 40)
        from public.profiles p
       where p.role in ('admin', 'staff');
      update public.orders
         set stall_alert_30_at = now(),
             wait_alerted_at = now()
       where id = r.id;
      v_stalled := v_stalled + 1;

    elsif r.wait_alerted_at is null or r.wait_alerted_at < now() - interval '6 hours' then
      v_text := public.order_stall_message('repeat', r.ref, v_merchant, r.sector, r.price_egp, v_mins, v_linked, v_wa);
      begin
        perform public.owner_telegram_send(v_text);
      exception when others then null;
      end;
      update public.orders set wait_alerted_at = now() where id = r.id;
      v_repeat := v_repeat + 1;
    end if;
  end loop;

  return jsonb_build_object('first', v_first, 'stalled', v_stalled, 'repeat', v_repeat);
end $function$;

-- The old entry point still exists for anything calling it; it goes through the same sweep.
create or replace function public.order_wait_alert_sweep() returns integer
language plpgsql security definer set search_path to '' as $function$
declare v jsonb;
begin
  v := public.order_stall_sweep();
  return coalesce((v->>'first')::int, 0) + coalesce((v->>'stalled')::int, 0) + coalesce((v->>'repeat')::int, 0);
end $function$;

-- ---------- an unassigned test order does not page the owner either ----------

create or replace function public.orders_unassigned_alert()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare v_sector text; v_txt text;
begin
  if new.provider_id is not null then return null; end if;
  if coalesce(new.is_test, false) then return null; end if;
  -- Home-service orders are assigned by the round-robin, which alerts on its own when nobody is free.
  if new.sector in ('maintenance','car') and new.item_id is not null then return null; end if;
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
end $function$;
