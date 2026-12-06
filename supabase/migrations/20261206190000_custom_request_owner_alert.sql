-- A new «اطلب أي حاجة» request has to reach the platform owner the moment it lands.
-- Same route the delivery and unassigned-order alerts already use: public.owner_telegram_send().
-- The message carries the request number, what is wanted, the area, and whether a photo came with it.

create or replace function public.custom_request_alert_text(
  p_ref text, p_body text, p_area text, p_address text, p_photos int
) returns text language sql immutable as $f$
  select 'طلب «أي حاجة» جديد' || E'\n'
      || 'رقم: ' || coalesce(p_ref, '') || E'\n'
      || 'مطلوب: ' || coalesce(p_body, '') || E'\n'
      || 'المنطقة: ' || coalesce(nullif(p_area, ''), 'مش محددة') || E'\n'
      || 'العنوان: ' || coalesce(nullif(p_address, ''), 'مش مكتوب') || E'\n'
      || 'صور: ' || case when coalesce(p_photos, 0) > 0 then 'فيه صورة' else 'مفيش' end
$f$;

create or replace function public.custom_requests_alert_owner() returns trigger
language plpgsql security definer set search_path to ''
as $f$
begin
  perform public.owner_telegram_send(public.custom_request_alert_text(
    new.ref, new.body, new.area, new.address, coalesce(array_length(new.photo_paths, 1), 0)
  ));
  return new;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'custom-request-alert', sqlerrm);
  return new;
end $f$;

drop trigger if exists custom_requests_alert_owner on public.custom_requests;
create trigger custom_requests_alert_owner after insert on public.custom_requests
for each row execute function public.custom_requests_alert_owner();
