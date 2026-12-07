-- A technician application reaches the founder through provider_apply_alert_owner with the full details
-- (name, specialty, area, proposed price). The generic notifications_owner_telegram line then sent a
-- second Telegram message for the same event, labelled «طلب تاجر جديد» (new merchant request), which is
-- the wrong kind and a duplicate. Skip that generic line for technician applications; merchants keep it.
create or replace function public.notifications_owner_telegram()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare v_text text;
begin
  if exists (select 1 from public.notifications n where n.kind = new.kind and n.ref_id = new.ref_id and n.id <> new.id and n.created_at > pg_catalog.now() - interval '2 minutes') then return new; end if;
  if new.kind = 'provider_signup' and exists (select 1 from public.providers p where p.id = new.ref_id and p.kind = 'technician') then return new; end if;
  v_text := case new.kind
    when 'provider_signup' then 'طلب تاجر جديد: ' || coalesce(new.info, '')
    when 'provider_approved' then 'اتعمد: ' || coalesce(new.info, '')
    when 'provider_rejected' then 'اترفض: ' || coalesce(new.info, '')
    when 'provider_new_order' then 'طلب جديد: ' || coalesce(new.info, '')
    else null end;
  if v_text is null then return new; end if;
  perform public.owner_telegram_send(v_text);
  return new;
end $function$;
