-- Migration: nudge the owner about "اطلب أي حاجة" requests that nobody quoted.
-- Mirrors the existing order_stall_sweep pattern (stamp columns on the row + pg_cron job).
-- Adds: is_test flag, 45-minute first nudge, one daily reminder, auto-stop when the status changes.
-- It never changes status, price or any customer-facing field.

begin;

alter table public.custom_requests add column if not exists is_test boolean not null default false;
alter table public.custom_requests add column if not exists alert_45_at timestamp with time zone;
alter table public.custom_requests add column if not exists remind_count integer not null default 0;
alter table public.custom_requests add column if not exists remind_day date;

create or replace function public.custom_request_is_test(p_customer uuid, p_ext text, p_phone text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select (p_customer is not null and exists (
            select 1 from public.profiles pr where pr.id = p_customer and pr.role = 'admin'))
      or (coalesce(p_phone, '') <> '' and exists (
            select 1 from public.profiles pr where pr.role = 'admin' and pr.phone = p_phone))
      or (coalesce(p_ext, '') <> '' and exists (
            select 1 from vault.decrypted_secrets s
             where s.name = 'wasla_telegram_chat_id' and s.decrypted_secret = p_ext))
$function$;

revoke all on function public.custom_request_is_test(uuid, text, text) from public;
grant execute on function public.custom_request_is_test(uuid, text, text) to postgres, service_role;

create or replace function public.custom_requests_mark_test()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  new.is_test := public.custom_request_is_test(new.customer_id, new.external_user_id, new.contact_phone);
  return new;
end $function$;

drop trigger if exists custom_requests_mark_test on public.custom_requests;
create trigger custom_requests_mark_test
  before insert on public.custom_requests
  for each row execute function public.custom_requests_mark_test();

create or replace function public.custom_requests_alert_owner()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if coalesce(new.is_test, false) then
    return new;
  end if;
  perform public.owner_telegram_send(public.custom_request_alert_text(
    new.ref, new.body, new.area, new.address, coalesce(array_length(new.photo_paths, 1), 0)
  ));
  return new;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'custom-request-alert', sqlerrm);
  return new;
end $function$;

create or replace function public.custom_requests_sweep()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  r record;
  v_mins int;
  v_days int;
  v_first int := 0;
  v_daily int := 0;
  v_today date := pg_catalog.timezone('Africa/Cairo', now())::date;
begin
  for r in
    select c.id, c.ref, c.body, c.area, c.created_at, c.alert_45_at, c.remind_day
      from public.custom_requests c
     where c.status = 'new'
       and not coalesce(c.is_test, false)
       and c.created_at < now() - interval '45 minutes'
       and (c.alert_45_at is null
            or (c.created_at < now() - interval '24 hours'
                and (c.remind_day is null or c.remind_day < v_today)))
     order by c.created_at
     limit 20
  loop
    v_mins := round(extract(epoch from (now() - r.created_at)) / 60);
    if r.alert_45_at is null then
      begin
        perform public.owner_telegram_send(
          'طلب «أي حاجة» لسه من غير سعر' || E'\n'
          || 'رقم: ' || coalesce(r.ref, '') || E'\n'
          || 'مطلوب: ' || left(coalesce(r.body, ''), 120) || E'\n'
          || 'المنطقة: ' || coalesce(nullif(r.area, ''), 'مش محددة') || E'\n'
          || 'بقاله: ' || v_mins::text || ' دقيقة' || E'\n'
          || 'افتح لوحة التشغيل وسعّره أو اقفله.'
        );
      exception when others then
        perform public.channel_send_failure('telegram', 'owner', 'custom-request-nudge', sqlerrm);
      end;
      update public.custom_requests set alert_45_at = now() where id = r.id;
      v_first := v_first + 1;
    else
      v_days := greatest(1, round(extract(epoch from (now() - r.created_at)) / 86400));
      begin
        perform public.owner_telegram_send(
          'تذكير: طلب «أي حاجة» لسه مفتوح' || E'\n'
          || 'رقم: ' || coalesce(r.ref, '') || E'\n'
          || 'مطلوب: ' || left(coalesce(r.body, ''), 120) || E'\n'
          || 'بقاله: ' || v_days::text || ' يوم' || E'\n'
          || 'سعّره أو اقفله عشان العميل ما يفضلش مستني.'
        );
      exception when others then
        perform public.channel_send_failure('telegram', 'owner', 'custom-request-remind', sqlerrm);
      end;
      update public.custom_requests
         set remind_count = remind_count + 1, remind_day = v_today
       where id = r.id;
      v_daily := v_daily + 1;
    end if;
  end loop;

  return jsonb_build_object('first', v_first, 'reminders', v_daily);
end $function$;

revoke all on function public.custom_requests_sweep() from public;
grant execute on function public.custom_requests_sweep() to postgres, service_role;

select cron.schedule('custom-request-sweep', '*/5 * * * *', 'select public.custom_requests_sweep()');

update public.custom_requests
   set is_test = true
 where ref in ('WQ-DAC4DD', 'WQ-296DD6');

commit;
