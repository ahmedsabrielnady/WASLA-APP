-- A home-service order that now goes straight to a technician must not also raise the generic
-- "new order with no shop" alert: the founder got two Telegram lines for one plumbing order, one of
-- them telling him to assign it by hand when it was already assigned. The generic alert now skips
-- orders that the round-robin handles, and the round-robin speaks up itself when nobody covers the item.

create or replace function public.orders_auto_assign_service()
returns trigger
language plpgsql
security definer
set search_path to ''
as $f$
declare v_pid uuid;
begin
  v_pid := public.assign_service_order(new.id, 'auto');
  if v_pid is null then
    begin
      perform public.owner_telegram_send(
        'طلب خدمة محتاج إسناد يدوي' || E'\n'
        || 'رقم الطلب: ' || coalesce(new.ref, '')
        || E'\nمفيش فني معتمد متاح للخدمة دي دلوقتي.'
      );
    exception when others then
      null;
    end;
  end if;
  return new;
exception when others then
  return new;
end $f$;

create or replace function public.orders_unassigned_alert()
returns trigger language plpgsql security definer set search_path to ''
as $f$
declare v_sector text; v_txt text;
begin
  if new.provider_id is not null then return null; end if;
  -- Home-service orders are assigned by the round-robin, which alerts on its own when nobody is free.
  if new.sector in ('maintenance','car') and new.item_id is not null then return null; end if;
  v_sector := case new.sector
    when 'nursing' then 'تمريض' when 'maintenance' then 'صيانة' when 'car' then 'سيارات'
    when 'education' then 'دروس' when 'delivery' then 'توصيل' when 'food' then 'مطاعم'
    when 'store' then 'متجر' else coalesce(new.sector, '') end;
  insert into public.notifications (user_id, kind, ref_id, info)
  select p.id, 'order_unassigned', new.id, left(concat_ws(' · ', nullif(new.ref, ''), nullif(v_sector, '')), 40)
    from public.profiles p where p.role in ('admin','staff');
  v_txt := 'طلب جديد من غير محل' || E'\n' || coalesce(new.ref, '') || ' — ' || v_sector || E'\n' || 'افتح لوحة التشغيل ووزّعه.';
  perform public.owner_telegram_send(v_txt);
  return null;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'unassigned-alert-error', sqlerrm);
  return null;
end $f$;
