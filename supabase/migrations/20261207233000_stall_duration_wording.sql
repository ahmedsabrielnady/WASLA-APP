-- The owner asked for one thing when the first stalled alert reached his phone: «4788 دقيقة» is
-- not a duration a person reads. Anything over an hour reads in hours, anything over a day reads in
-- days, in the Telegram messages and in the console's «طلبات واقفة» section alike.
--
-- human_duration(minutes) is the one place that decides the wording, so the alert and the screen can
-- never drift apart.

create or replace function public.human_duration(p_minutes integer) returns text
language sql immutable set search_path to '' as $function$
  with v as (
    select case
             when coalesce(p_minutes, 0) < 60 then coalesce(p_minutes, 0)
             when p_minutes < 1440 then round(p_minutes / 60.0)::int
             else round(p_minutes / 1440.0)::int
           end as n,
           case
             when coalesce(p_minutes, 0) < 60 then 'min'
             when p_minutes < 1440 then 'hour'
             else 'day'
           end as unit
  )
  select case
           when n = 2 then case unit when 'min' then 'دقيقتين' when 'hour' then 'ساعتين' else 'يومين' end
           when n = 1 then '1 ' || case unit when 'min' then 'دقيقة' when 'hour' then 'ساعة' else 'يوم' end
           when n between 3 and 10 then n::text || ' ' || case unit when 'min' then 'دقايق' when 'hour' then 'ساعات' else 'أيام' end
           else n::text || ' ' || case unit when 'min' then 'دقيقة' when 'hour' then 'ساعة' else 'يوم' end
         end
    from v
$function$;

grant execute on function public.human_duration(integer) to authenticated;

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
      v_text := 'طلب مستني تأكيد من ' || public.human_duration(v_mins) || E'\n'
        || coalesce(r.ref, '') || ' — ' || coalesce(v_merchant, 'تاجر غير معروف')
        || ' — ' || coalesce(r.sector, '')
        || case when v_linked then '' else E'\nالتاجر مش مربوط بتليجرام: التنبيه وصله في جرس الموقع بس.' end
        || E'\nافتح لوحة التشغيل ← طلبات واقفة.';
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
      v_text := '⚠️ طلب واقف بقاله ' || public.human_duration(v_mins) || E'\n'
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
      select p.id, 'order_waiting', r.id, left(concat_ws(' · ', nullif(r.ref, ''), 'واقف ' || public.human_duration(v_mins)), 40)
        from public.profiles p
       where p.role in ('admin', 'staff');
      update public.orders
         set stall_alert_30_at = now(),
             wait_alerted_at = now()
       where id = r.id;
      v_stalled := v_stalled + 1;

    elsif r.wait_alerted_at is null or r.wait_alerted_at < now() - interval '6 hours' then
      v_text := 'لسه واقف: ' || coalesce(r.ref, '') || ' — ' || coalesce(v_merchant, 'تاجر غير معروف')
        || E'\nبقاله ' || public.human_duration(v_mins) || ' من غير تأكيد.';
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
