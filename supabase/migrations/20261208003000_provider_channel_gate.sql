-- The founder's rule, narrowed: an account is approved when the platform can reach it on at least
-- one channel. A Shubra merchant who will not install Telegram is not a lost merchant if his
-- WhatsApp number is on file, because the owner can open that chat from the stalled-order alert.
-- Only an account with neither channel is refused.

create or replace function public.guard_provider_approval_needs_telegram()
returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if new.approved and not coalesce(old.approved, false)
     and not exists (select 1 from public.provider_telegram t
                      where t.user_id = new.user_id and t.chat_id is not null)
     and not exists (select 1 from public.provider_contacts c
                      where c.provider_id = new.id and c.phone ~ '^01[0-9]{9}$') then
    raise exception 'اربط تيليجرام أو سجل رقم واتساب' using errcode = '42501';
  end if;
  return new;
end $function$;

-- The same rule for the staff approval button, so it fails with the same sentence.
create or replace function public.approve_provider(p_provider uuid)
returns void
language plpgsql security definer set search_path to '' as $function$
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  if exists (select 1 from public.providers p where p.id = p_provider and not p.approved)
     and not exists (select 1 from public.providers p
                       join public.provider_telegram t on t.user_id = p.user_id
                      where p.id = p_provider and t.chat_id is not null)
     and not exists (select 1 from public.provider_contacts c
                      where c.provider_id = p_provider and c.phone ~ '^01[0-9]{9}$') then
    raise exception 'اربط تيليجرام أو سجل رقم واتساب' using errcode = '42501';
  end if;
  update public.providers set approved = true where id = p_provider;
  if not found then raise exception 'مقدم الخدمة مش موجود' using errcode = 'P0002'; end if;
end $function$;

-- The console reads the merchant's channel and number in one call; staff only, and the number never
-- leaves the console.
create or replace function public.staff_provider_contacts()
returns table(provider_id uuid, phone text, telegram_linked boolean)
language sql stable security definer set search_path to '' as $function$
  select p.id,
         c.phone,
         exists (select 1 from public.provider_telegram t
                  where t.user_id = p.user_id and t.chat_id is not null)
    from public.providers p
    left join public.provider_contacts c on c.provider_id = p.id
   where public.is_staff()
$function$;

revoke all on function public.staff_provider_contacts() from public;
grant execute on function public.staff_provider_contacts() to authenticated;

-- The alert now names the channel the merchant can actually be reached on.
create or replace function public.order_stall_message(
  p_stage text, p_ref text, p_merchant text, p_sector text, p_price integer,
  p_mins integer, p_linked boolean, p_wa text
) returns text
language plpgsql immutable set search_path to '' as $function$
declare
  v_channel text := case
    when p_linked then ''
    when p_wa is not null then E'\nقناة التاجر: واتساب فقط.'
    else E'\nالتاجر مش مربوط بتليجرام ومفيش رقم مسجل: التنبيه وصله في جرس الموقع بس.'
  end;
  v_wa_line text := case when p_wa is not null then E'\nواتساب التاجر: ' || p_wa else '' end;
begin
  if p_stage = 'first' then
    return 'طلب مستني تأكيد من ' || public.human_duration(p_mins) || E'\n'
      || coalesce(p_ref, '') || ' — ' || coalesce(p_merchant, 'تاجر غير معروف')
      || ' — ' || coalesce(p_sector, '')
      || v_channel || v_wa_line
      || E'\nافتح لوحة التشغيل ← طلبات واقفة.';
  elsif p_stage = 'stalled' then
    return '⚠️ طلب واقف بقاله ' || public.human_duration(p_mins) || E'\n'
      || coalesce(p_ref, '') || ' — ' || coalesce(p_merchant, 'تاجر غير معروف')
      || ' — ' || coalesce(p_sector, '')
      || case when p_price is not null then E'\nالقيمة: ' || p_price::text || ' ج.م' else '' end
      || v_channel || v_wa_line
      || E'\nمفيش تأكيد من التاجر. القرار ليك: أكد أو الغِ من «طلبات واقفة».';
  else
    return 'لسه واقف: ' || coalesce(p_ref, '') || ' — ' || coalesce(p_merchant, 'تاجر غير معروف')
      || E'\nبقاله ' || public.human_duration(p_mins) || ' من غير تأكيد.'
      || v_wa_line;
  end if;
end $function$;

revoke all on function public.order_stall_message(text, text, text, text, integer, integer, boolean, text) from public;
