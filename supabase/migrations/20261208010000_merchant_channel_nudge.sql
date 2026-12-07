-- A merchant with no channel loses the sale without anyone noticing: OR-C279780F sat from 4 December
-- because nothing on the merchant's side ever rang. Telegram is now required at approval unless a
-- WhatsApp number is on file, and this keeps asking for the number until it exists.
--
-- Not blocking: the merchant keeps working, the banner stays, and they hear about it once in the app
-- (and on Telegram if their chat is linked).

create or replace function public.provider_channel_status()
returns jsonb
language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'telegram', exists (select 1 from public.provider_telegram t
                         where t.user_id = (select auth.uid()) and t.chat_id is not null),
    'phone', (select c.phone
                from public.provider_contacts c
                join public.providers p on p.id = c.provider_id
               where p.user_id = (select auth.uid()) and c.phone ~ '^01[0-9]{9}$'
               limit 1)
  )
$function$;

revoke all on function public.provider_channel_status() from public;
grant execute on function public.provider_channel_status() to authenticated;

create or replace function public.provider_channel_nudge()
returns integer
language plpgsql security definer set search_path to '' as $function$
declare
  r record;
  v_n integer := 0;
begin
  for r in
    select p.id, p.user_id,
           (select t.chat_id from public.provider_telegram t
             where t.user_id = p.user_id and t.chat_id is not null limit 1) as chat
      from public.providers p
     where p.active and p.approved and not p.is_test and p.user_id is not null
       and not exists (select 1 from public.provider_contacts c
                        where c.provider_id = p.id and c.phone ~ '^01[0-9]{9}$')
       and not exists (select 1 from public.notifications n
                        where n.user_id = p.user_id and n.kind = 'provider_no_phone')
  loop
    insert into public.notifications(user_id, kind, ref_id, info)
    values (r.user_id, 'provider_no_phone', r.id, 'سجل رقم واتساب عشان الطلبات توصلك');
    if r.chat is not null then
      begin
        perform public.telegram_send_to(
          r.chat::text,
          'محتاجين رقم واتساب' || E'\n'
          || 'من غيره الطلبات الجديدة مش بتوصلك غير لما تفتح الصفحة، وده بيضيع عليك البيع.'
          || E'\nسجّله من مساحتك: رقم موبايل التواصل.'
        );
      exception when others then null;
      end;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;

revoke all on function public.provider_channel_nudge() from public;

do $do$
begin
  if exists (select 1 from cron.job where jobname = 'provider-channel-nudge') then
    perform cron.unschedule('provider-channel-nudge');
  end if;
end $do$;

select cron.schedule('provider-channel-nudge', '0 7 * * *', 'select public.provider_channel_nudge()');

-- notifications only accepts known kinds. The list is read from the table itself, so a project that
-- has drifted (test has kinds production never had) still ends up with one working constraint.
do $do$
declare
  v_list text;
begin
  select pg_catalog.string_agg(pg_catalog.quote_literal(kind), ', ')
    into v_list
    from (select distinct kind from public.notifications) k;
  v_list := coalesce(v_list || ', ', '') || pg_catalog.quote_literal('provider_no_phone');
  execute 'alter table public.notifications drop constraint if exists notifications_kind_check';
  execute 'alter table public.notifications add constraint notifications_kind_check check (kind = any (array[' || v_list || ']))';
end $do$;
