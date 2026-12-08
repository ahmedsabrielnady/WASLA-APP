-- The stall clock is now measured in shop time, not in days of silence. Approved by the owner
-- 2026-12-08:
--   10 minutes   first alert (as before)
--   30 minutes   «واقف» alert with the amount and the two choices (as before)
--   hourly inside 09:00–22:00 Cairo, capped at 8 nudges
--   after those 8, once a day at 10:00 Cairo while the order is still 'new'
--   72 hours     one final line, then the order stops nudging until someone touches it
--
-- Two things this fixes beyond the numbers. A stall that starts at 2am no longer sends a stale
-- «مستني 10 دقايق» line at 09:00 next to a fresh «واقف» line for the same order: an order that is
-- already past 30 minutes when the sweep first reaches it gets the clearer «واقف» message once, and
-- both stamps are written, so the owner is not told the same thing twice. And nothing about a stall
-- is queued overnight any more, because the repeat phase only runs while the shop is open; the
-- night queue is left for alerts that are genuinely about a person waiting (tickets, new orders).

alter table public.orders add column if not exists stall_nudge_count integer not null default 0;
alter table public.orders add column if not exists stall_daily_at timestamptz;
alter table public.orders add column if not exists stall_final_at timestamptz;

create or replace function public.cairo_hour(p_at timestamptz default now())
returns integer language sql stable set search_path to '' as $function$
  select pg_catalog.date_part('hour', pg_catalog.timezone('Africa/Cairo', coalesce(p_at, now())))::int
$function$;

revoke all on function public.cairo_hour(timestamptz) from public, anon, authenticated;

create or replace function public.shop_hours(p_at timestamptz default now())
returns boolean language sql stable set search_path to '' as $function$
  select public.cairo_hour(coalesce(p_at, now())) >= 9
     and public.cairo_hour(coalesce(p_at, now())) < 22
$function$;

revoke all on function public.shop_hours(timestamptz) from public, anon, authenticated;

create or replace function public.order_stall_message(
  p_stage text, p_ref text, p_merchant text, p_sector text, p_price integer,
  p_mins integer, p_linked boolean, p_wa text
) returns text
language plpgsql immutable set search_path to '' as $function$
declare
  v_wa_line text := case when p_wa is not null then E'\nواتساب التاجر: ' || p_wa
                         else E'\nمفيش رقم واتساب متسجل للتاجر.' end;
begin
  if p_stage = 'first' then
    return 'طلب مستني تأكيد من ' || public.human_duration(p_mins) || E'\n'
      || coalesce(p_ref, '') || ' — ' || coalesce(p_merchant, 'تاجر غير معروف')
      || ' — ' || coalesce(p_sector, '')
      || case when p_linked then '' else E'\nالتاجر مش مربوط بتليجرام: التنبيه وصله في جرس الموقع بس.' end
      || v_wa_line
      || E'\nافتح لوحة التشغيل ← طلبات واقفة.';
  elsif p_stage = 'stalled' then
    return '⚠️ طلب واقف بقاله ' || public.human_duration(p_mins) || E'\n'
      || coalesce(p_ref, '') || ' — ' || coalesce(p_merchant, 'تاجر غير معروف')
      || ' — ' || coalesce(p_sector, '')
      || case when p_price is not null then E'\nالقيمة: ' || p_price::text || ' ج.م' else '' end
      || case when p_linked then '' else E'\nالتاجر مش مربوط بتليجرام.' end
      || v_wa_line
      || E'\nمفيش تأكيد من التاجر. القرار ليك: أكد أو الغِ من «طلبات واقفة».';
  elsif p_stage = 'final' then
    return 'آخر تنبيه: ' || coalesce(p_ref, '') || ' — ' || coalesce(p_merchant, 'تاجر غير معروف')
      || E'\nالطلب لسه مفتوح بقاله ' || public.human_duration(p_mins) || ' من غير تأكيد.'
      || case when p_wa is not null then E'\nواتساب التاجر: ' || p_wa else '' end
      || E'\nمش هبعت تاني عن الطلب ده. قراره في «طلبات واقفة».';
  else
    return 'لسه واقف: ' || coalesce(p_ref, '') || ' — ' || coalesce(p_merchant, 'تاجر غير معروف')
      || E'\nبقاله ' || public.human_duration(p_mins) || ' من غير تأكيد.'
      || case when p_wa is not null then E'\nواتساب: ' || p_wa else '' end;
  end if;
end $function$;

revoke all on function public.order_stall_message(text, text, text, text, integer, integer, boolean, text) from public, anon, authenticated;

create or replace function public.order_stall_sweep() returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare
  r record;
  v_merchant text;
  v_linked boolean;
  v_mins int;
  v_wa text;
  v_text text;
  v_shop boolean := public.shop_hours();
  v_hour int := public.cairo_hour();
  v_today date := pg_catalog.timezone('Africa/Cairo', now())::date;
  v_first int := 0;
  v_stalled int := 0;
  v_repeat int := 0;
  v_daily int := 0;
  v_final int := 0;
begin
  for r in
    select o.id, o.ref, o.sector, o.created_at, o.price_egp, o.provider_id,
           o.owner_alert_10_at, o.stall_alert_30_at, o.wait_alerted_at,
           o.stall_nudge_count, o.stall_daily_at, o.stall_final_at
      from public.orders o
     where o.status = 'new'
       -- A test order never pages the owner.
       and not coalesce(o.is_test, false)
       and o.created_at < now() - interval '10 minutes'
       -- Only orders that still owe a message: otherwise fifty already-alerted orders would fill
       -- the batch and a newly stalled order would wait behind them.
       and (
         o.owner_alert_10_at is null
         or o.stall_alert_30_at is null
         or (o.stall_final_at is null and o.created_at < now() - interval '72 hours')
         or (o.stall_nudge_count < 8 and v_shop
             and (o.wait_alerted_at is null or o.wait_alerted_at < now() - interval '1 hour'))
         or (o.stall_nudge_count >= 8 and v_hour = 10
             and (o.stall_daily_at is null
                  or pg_catalog.timezone('Africa/Cairo', o.stall_daily_at)::date < v_today))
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
    -- One tap for the owner: the merchant's own WhatsApp, with the ref already written.
    v_wa := public.provider_whatsapp_link(r.provider_id,
             '%D8%A3%D9%87%D9%84%D8%A7%D9%8B%D8%8C%20%D8%A8%D8%AE%D8%B5%D9%88%D8%B5%20%D8%A7%D9%84%D8%B7%D9%84%D8%A8%20' || coalesce(r.ref, '') || '%20%E2%80%94%20%D9%85%D8%AD%D8%AA%D8%A7%D8%AC%20%D8%AA%D8%A3%D9%83%D9%8A%D8%AF%20%D8%AD%D8%B6%D8%B1%D8%AA%D9%83');

    if r.owner_alert_10_at is null then
      if v_mins >= 30 then
        -- Reached late (overnight, or the sweep was down): one clearer message, both stamps.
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
           set owner_alert_10_at = now(),
               stall_alert_30_at = now(),
               wait_alerted_at = now()
         where id = r.id;
        v_stalled := v_stalled + 1;
      elsif v_shop then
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
      end if;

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

    elsif r.stall_final_at is null and now() - r.created_at >= interval '72 hours' then
      v_text := public.order_stall_message('final', r.ref, v_merchant, r.sector, r.price_egp, v_mins, v_linked, v_wa);
      begin
        perform public.owner_telegram_send(v_text);
      exception when others then null;
      end;
      update public.orders set stall_final_at = now() where id = r.id;
      v_final := v_final + 1;

    elsif r.stall_nudge_count < 8 and v_shop
          and (r.wait_alerted_at is null or r.wait_alerted_at < now() - interval '1 hour') then
      v_text := public.order_stall_message('repeat', r.ref, v_merchant, r.sector, r.price_egp, v_mins, v_linked, v_wa);
      begin
        perform public.owner_telegram_send(v_text);
      exception when others then null;
      end;
      update public.orders
         set wait_alerted_at = now(),
             stall_nudge_count = stall_nudge_count + 1
       where id = r.id;
      v_repeat := v_repeat + 1;

    elsif r.stall_nudge_count >= 8 and v_hour = 10
          and (r.stall_daily_at is null
               or pg_catalog.timezone('Africa/Cairo', r.stall_daily_at)::date < v_today) then
      v_text := public.order_stall_message('repeat', r.ref, v_merchant, r.sector, r.price_egp, v_mins, v_linked, v_wa);
      begin
        perform public.owner_telegram_send(v_text);
      exception when others then null;
      end;
      update public.orders
         set stall_daily_at = now(),
             wait_alerted_at = now()
       where id = r.id;
      v_daily := v_daily + 1;
    end if;
  end loop;

  return jsonb_build_object('first', v_first, 'stalled', v_stalled, 'repeat', v_repeat,
                            'daily', v_daily, 'final', v_final);
end $function$;

revoke all on function public.order_stall_sweep() from public, anon, authenticated;

-- The old entry point still exists for anything calling it; it goes through the same sweep.
create or replace function public.order_wait_alert_sweep() returns integer
language plpgsql security definer set search_path to '' as $function$
declare v jsonb;
begin
  v := public.order_stall_sweep();
  return coalesce((v->>'first')::int, 0) + coalesce((v->>'stalled')::int, 0)
       + coalesce((v->>'repeat')::int, 0) + coalesce((v->>'daily')::int, 0)
       + coalesce((v->>'final')::int, 0);
end $function$;

revoke all on function public.order_wait_alert_sweep() from public, anon, authenticated;
