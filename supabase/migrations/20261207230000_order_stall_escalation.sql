-- A store order with no answer used to go quiet. OR-C279780F stayed 'new' from 4 December: one
-- alert went out on 5 December and then nothing, because the sweep only re-alerted orders created
-- after 6 December 16:00. The owner found out three days later, from the customer's own question.
--
-- The sweep now escalates and never goes silent while an order is still waiting:
--   10 minutes  → owner Telegram + console notification: the ref, the merchant, and whether that
--                 merchant has a Telegram chat linked at all (so the owner knows the bell was the
--                 only channel that reached him).
--   30 minutes  → a clearer "stalled" alert with the amount and the two choices.
--   every 6 hours after that, while the order is still 'new' → one line: how long it has been stuck.
--
-- It never cancels an order and never changes a status: the decision stays with the owner.

alter table public.orders add column if not exists owner_alert_10_at timestamptz;
alter table public.orders add column if not exists stall_alert_30_at timestamptz;
-- Production got this column from a dashboard patch whose migration file is only comments; the test
-- project never had it. One shape on both.
alter table public.orders add column if not exists wait_alerted_at timestamptz;

create or replace function public.order_stall_sweep() returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare
  r record;
  v_merchant text;
  v_linked boolean;
  v_mins int;
  v_hours int;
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

    if r.owner_alert_10_at is null then
      v_text := 'طلب مستني تأكيد من ' || v_mins::text || ' دقيقة' || E'\n'
        || coalesce(r.ref, '') || ' — ' || coalesce(v_merchant, 'تاجر غير معروف')
        || ' — ' || coalesce(r.sector, '')
        || case when v_linked then '' else E'\nالتاجر مش مربوط بتليجرام: التنبيه وصله في جرس الموقع بس.' end
        || E'\nافتح لوحة التشغيل ← طلبات واقفة.';
      begin
        perform public.owner_telegram_send(v_text);
      exception when others then null;
      end;
      insert into public.notifications (user_id, kind, ref_id, info)
      select p.id, 'order_waiting', r.id, left(concat_ws(' · ', nullif(r.ref, ''), 'مستني ' || v_mins::text || ' د'), 40)
        from public.profiles p
       where p.role in ('admin', 'staff');
      update public.orders
         set owner_alert_10_at = now(),
             wait_alerted_at = coalesce(wait_alerted_at, now())
       where id = r.id;
      v_first := v_first + 1;

    elsif r.stall_alert_30_at is null and v_mins >= 30 then
      v_text := '⚠️ طلب واقف بقاله ' || v_mins::text || ' دقيقة' || E'\n'
        || coalesce(r.ref, '') || ' — ' || coalesce(v_merchant, 'تاجر غير معروف')
        || ' — ' || coalesce(r.sector, '')
        || case when r.price_egp is not null then E'\nالقيمة: ' || r.price_egp::text || ' ج.م' else '' end
        || case when v_linked then '' else E'\nالتاجر مش مربوط بتليجرام.' end
        || E'\nمفيش تأكيد من التاجر. القرار ليك: أكد أو الغِ من «طلبات واقفة».';
      begin
        perform public.owner_telegram_send(v_text);
      exception when others then null;
      end;
      insert into public.notifications (user_id, kind, ref_id, info)
      select p.id, 'order_waiting', r.id, left(concat_ws(' · ', nullif(r.ref, ''), 'واقف ' || v_mins::text || ' د'), 40)
        from public.profiles p
       where p.role in ('admin', 'staff');
      update public.orders
         set stall_alert_30_at = now(),
             wait_alerted_at = now()
       where id = r.id;
      v_stalled := v_stalled + 1;

    elsif r.wait_alerted_at is null or r.wait_alerted_at < now() - interval '6 hours' then
      v_text := 'لسه واقف: ' || coalesce(r.ref, '') || ' — ' || coalesce(v_merchant, 'تاجر غير معروف')
        || E'\nبقاله ' || v_hours::text || ' ساعة من غير تأكيد.';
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

revoke all on function public.order_stall_sweep() from public;

-- The old name keeps working for anything that still calls it, and returns the number of orders
-- the sweep spoke about.
create or replace function public.order_wait_alert_sweep() returns integer
language plpgsql security definer set search_path to '' as $function$
declare v jsonb;
begin
  v := public.order_stall_sweep();
  return coalesce((v->>'first')::int, 0) + coalesce((v->>'stalled')::int, 0) + coalesce((v->>'repeat')::int, 0);
end $function$;

-- Every two minutes: a 10-minute promise needs a tighter clock than the old five.
do $do$
begin
  if exists (select 1 from cron.job where jobname = 'order-wait-alerts') then
    perform cron.unschedule('order-wait-alerts');
  end if;
end $do$;

select cron.schedule('order-wait-alerts', '*/2 * * * *', 'select public.order_stall_sweep()');
