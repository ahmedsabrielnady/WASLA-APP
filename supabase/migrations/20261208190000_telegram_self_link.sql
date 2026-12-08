-- The merchant Telegram link, made to actually complete: the bot reads a code out of "/start CODE" and the
-- code it gets has to be the shape it accepts. The webhook matches exactly 8 characters, and this function
-- was issuing 14, so no code ever bound. Same 15-minute expiry, same one-per-account row.
--
-- Also: a merchant can now unlink, because a chat bound to the wrong account is worse than none.

create or replace function public.provider_telegram_link_code()
returns text
language plpgsql security definer set search_path to '' as $function$
declare v_code text; v_try int := 0;
begin
  if (select auth.uid()) is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if not exists (select 1 from public.providers p where p.user_id = (select auth.uid()) and p.active) then
    raise exception 'الحساب مش مسجل كمقدم خدمة' using errcode = '42501';
  end if;
  loop
    v_code := pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.provider_telegram t where t.link_code = v_code and t.user_id <> (select auth.uid()));
    v_try := v_try + 1;
    if v_try > 8 then raise exception 'تعذر إنشاء كود الربط. جرّب تاني' using errcode = '55000'; end if;
  end loop;
  insert into public.provider_telegram(user_id, link_code, link_expires_at)
  values ((select auth.uid()), v_code, now() + interval '15 minutes')
  on conflict (user_id) do update
    set link_code = excluded.link_code, link_expires_at = excluded.link_expires_at;
  return v_code;
end $function$;

revoke all on function public.provider_telegram_link_code() from public, anon;
grant execute on function public.provider_telegram_link_code() to authenticated;

-- Unlink: the merchant's own row only, so no one can unbind another account's chat.
create or replace function public.provider_telegram_unlink()
returns void
language plpgsql security definer set search_path to '' as $function$
begin
  if (select auth.uid()) is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  delete from public.provider_telegram where user_id = (select auth.uid());
end $function$;

revoke all on function public.provider_telegram_unlink() from public, anon;
grant execute on function public.provider_telegram_unlink() to authenticated;
