-- One owner message per order, never two.
--
-- notifications_owner_telegram() already forwards every new-order notification to the owner as a
-- generic line ("طلب جديد: …"). merchant_unreachable_owner_alert() adds the actionable line (store,
-- order number, account phone) when the merchant has no channel at all. Both firing would double the
-- owner's phone for the same order, so the generic line stands down in exactly that case, and the
-- channel test lives in one place.

create or replace function public.merchant_has_channel(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (select 1 from public.provider_telegram t
                  where t.user_id = p_user and t.chat_id is not null)
      or exists (select 1 from public.provider_contacts c
                   join public.providers p on p.id = c.provider_id
                  where p.user_id = p_user and c.phone ~ '^01[0-9]{9}$')
$function$;

revoke all on function public.merchant_has_channel(uuid) from public, anon, authenticated;
grant execute on function public.merchant_has_channel(uuid) to service_role;

create or replace function public.merchant_unreachable_owner_alert()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare
  v_store text; v_phone text; v_ref text; v_name text; v_qty int; v_is_test boolean;
begin
  if new.kind <> 'provider_new_order' then return null; end if;
  select coalesce(o.is_test, false), o.ref, nullif(o.product_name, ''), o.quantity
    into v_is_test, v_ref, v_name, v_qty
    from public.orders o where o.id = new.ref_id;
  if coalesce(v_is_test, false) then return null; end if;
  if public.merchant_has_channel(new.user_id) then return null; end if;
  select p.display_name, pr.phone into v_store, v_phone
    from public.providers p left join public.profiles pr on pr.id = p.user_id
   where p.user_id = new.user_id
   order by p.created_at desc limit 1;
  perform public.owner_telegram_send(
    'طلب جديد ومفيش قناة توصّله للتاجر'
    || E'\nالمتجر: ' || coalesce(v_store, 'متجر')
    || case when v_ref is not null then E'\nرقم الطلب: ' || v_ref else '' end
    || case when v_name is not null then E'\nالمنتج: ' || left(v_name, 80)
            || case when coalesce(v_qty, 1) > 1 then ' × ' || v_qty::text else '' end else '' end
    || case when v_phone is not null then E'\nموبايل الحساب: ' || v_phone else '' end
    || E'\nكلّم التاجر وبلّغه، الطلب مستني تأكيد.'
  );
  return null;
exception when others then
  return null;
end $function$;

revoke all on function public.merchant_unreachable_owner_alert() from public, anon, authenticated;
grant execute on function public.merchant_unreachable_owner_alert() to service_role;

create or replace function public.notifications_owner_telegram()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare v_text text;
begin
  if exists (select 1 from public.notifications n where n.kind = new.kind and n.ref_id = new.ref_id and n.id <> new.id and n.created_at > pg_catalog.now() - interval '2 minutes') then return new; end if;
  if new.kind = 'provider_signup' and exists (select 1 from public.providers p where p.id = new.ref_id and p.kind = 'technician') then return new; end if;
  -- The merchant cannot be reached: merchant_unreachable_owner_alert() sends the actionable line, so
  -- this generic one would only be a second buzz for the same order.
  if new.kind = 'provider_new_order' and not public.merchant_has_channel(new.user_id) then return new; end if;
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

revoke all on function public.notifications_owner_telegram() from public, anon, authenticated;
grant execute on function public.notifications_owner_telegram() to service_role;
