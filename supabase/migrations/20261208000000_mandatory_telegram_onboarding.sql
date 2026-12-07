-- Two things the owner asked for after OR-C279780F sat unanswered for three days.
--
-- 1) Telegram stops being optional on a provider account. The link code now works from the moment a
--    provider applies (approval is what waits for the link, not the other way round), and approval
--    itself refuses an account the platform cannot reach: a merchant nobody can alert is a merchant
--    whose orders go quiet. The phone number can also be saved before approval, because it is the
--    WhatsApp route the owner uses when Telegram is not answered.
--
-- 2) Every stalled-order alert carries the merchant's WhatsApp as a ready link, with the ref already
--    typed, so the owner answers in one tap instead of hunting for a number. The number is read from
--    provider_contacts at send time; nothing is hardcoded.

create or replace function public.provider_whatsapp_link(p_provider uuid, p_text text default null)
returns text
language sql stable security definer set search_path to '' as $function$
  select case
           when c.phone is null or c.phone !~ '^01[0-9]{9}$' then null
           else 'https://wa.me/2' || c.phone || coalesce('?text=' || p_text, '')
         end
    from public.providers p
    left join public.provider_contacts c on c.provider_id = p.id
   where p.id = p_provider
$function$;

revoke all on function public.provider_whatsapp_link(uuid, text) from public;
grant execute on function public.provider_whatsapp_link(uuid, text) to authenticated;

-- A provider can start the Telegram link while his application is still pending.
create or replace function public.provider_telegram_link_code()
returns text
language plpgsql security definer set search_path to '' as $function$
declare v_code text;
begin
  if (select auth.uid()) is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if not exists (select 1 from public.providers p where p.user_id = (select auth.uid()) and p.active) then
    raise exception 'الحساب مش مسجل كمقدم خدمة' using errcode = '42501';
  end if;
  v_code := pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 14));
  insert into public.provider_telegram(user_id, link_code, link_expires_at)
  values ((select auth.uid()), v_code, now() + interval '15 minutes')
  on conflict (user_id) do update set link_code = excluded.link_code, link_expires_at = excluded.link_expires_at;
  return v_code;
end $function$;

-- The WhatsApp number is what the owner calls on, so it can be saved before approval too.
create or replace function public.provider_set_phone(p_phone text)
returns void
language plpgsql security definer set search_path to '' as $function$
declare v_me uuid;
begin
  select id into v_me from public.providers where user_id = (select auth.uid()) and active;
  if v_me is null then raise exception 'غير مصرح' using errcode='42501'; end if;
  if p_phone is null or p_phone !~ '^01[0-9]{9}$' then raise exception 'رقم الموبايل غير صحيح' using errcode='22023'; end if;
  insert into public.provider_contacts(provider_id, phone) values (v_me, p_phone)
  on conflict (provider_id) do update set phone = excluded.phone;
end $function$;

-- Approval is the gate: an account that cannot receive an alert is not approved.
create or replace function public.approve_provider(p_provider uuid)
returns void
language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  if exists (select 1 from public.providers p where p.id = p_provider and not p.approved)
     and not exists (select 1 from public.providers p
                       join public.provider_telegram t on t.user_id = p.user_id
                      where p.id = p_provider and t.chat_id is not null) then
    raise exception 'مينفعش نعتمد الحساب قبل ما يربط تيليجرام: كل تنبيهات الطلبات بتروح هناك' using errcode = '42501';
  end if;
  update public.providers set approved = true where id = p_provider;
  if not found then raise exception 'مقدم الخدمة مش موجود' using errcode = 'P0002'; end if;
end $function$;

-- One place builds the alert text, so what the owner reads on Telegram can be printed and checked
-- before anything is sent.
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
  else
    return 'لسه واقف: ' || coalesce(p_ref, '') || ' — ' || coalesce(p_merchant, 'تاجر غير معروف')
      || E'\nبقاله ' || public.human_duration(p_mins) || ' من غير تأكيد.'
      || case when p_wa is not null then E'\nواتساب: ' || p_wa else '' end;
  end if;
end $function$;

revoke all on function public.order_stall_message(text, text, text, text, integer, integer, boolean, text) from public;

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


-- One guard for every approval path: the staff RPC, the founder's approve-with-service RPC, and a
-- hand edit in the dashboard all hit the same trigger, so no route can approve an unreachable
-- account by accident.
create or replace function public.guard_provider_approval_needs_telegram()
returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if new.approved and not coalesce(old.approved, false)
     and not exists (select 1 from public.provider_telegram t
                      where t.user_id = new.user_id and t.chat_id is not null) then
    raise exception 'مينفعش نعتمد الحساب قبل ما يربط تيليجرام: كل تنبيهات الطلبات بتروح هناك' using errcode = '42501';
  end if;
  return new;
end $function$;

drop trigger if exists providers_need_telegram_before_approval on public.providers;
create trigger providers_need_telegram_before_approval
  before insert or update on public.providers
  for each row execute function public.guard_provider_approval_needs_telegram();
