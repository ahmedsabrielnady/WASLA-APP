-- Same hole, second door: when a merchant has no channel at all, merchant_unreachable_owner_alert()
-- sends the owner an actionable line. It checked the order's is_test but not the account behind it,
-- so a test provider's order still reached the owner's phone. The provider guard now decides here too.
create or replace function public.merchant_unreachable_owner_alert()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  v_store text; v_phone text; v_ref text; v_name text; v_qty int; v_is_test boolean; v_provider uuid;
begin
  if new.kind <> 'provider_new_order' then return null; end if;
  select coalesce(o.is_test, false), o.ref, nullif(o.product_name, ''), o.quantity
    into v_is_test, v_ref, v_name, v_qty
    from public.orders o where o.id = new.ref_id;
  if coalesce(v_is_test, false) then return null; end if;
  if public.merchant_has_channel(new.user_id) then return null; end if;
  select p.id into v_provider from public.providers p
   where p.user_id = new.user_id order by p.created_at desc limit 1;
  if public.provider_alert_is_test(new.user_id, v_provider) then return null; end if;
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
