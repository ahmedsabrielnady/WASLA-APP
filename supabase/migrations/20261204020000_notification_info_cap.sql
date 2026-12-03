-- The merchant order line must fit notifications.info, which is capped at 40 characters.
-- It did not, so the insert was rejected inside the order's own transaction and the order rolled back.
-- The line now shortens only the product name: the amount and "محتاج تأكيد" always survive.
create or replace function public.notify_provider_new_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_info text; v_name text; v_full text; v_tail text; v_room int;
begin
  if new.provider_id is null then return null; end if;
  if tg_op = 'UPDATE' and new.provider_id is not distinct from old.provider_id then return null; end if;
  v_name := nullif(new.product_name, '');
  if v_name is null and new.product_id is not null then
    select name into v_name from public.products where id = new.product_id;
  end if;
  v_tail := pg_catalog.concat_ws(' · ',
    case when new.price_egp is not null then new.price_egp::text || ' ج.م' else null end,
    'محتاج تأكيد');
  -- notifications.info is capped at 40 characters. Shorten the product name, never the amount or the ask.
  v_full := pg_catalog.coalesce(v_name, '');
  v_room := pg_catalog.greatest(0, 40 - pg_catalog.char_length(v_tail) - 3);
  v_name := pg_catalog.left(v_full, v_room);
  if pg_catalog.char_length(v_name) < pg_catalog.char_length(v_full) then
    v_name := pg_catalog.nullif(pg_catalog.btrim(pg_catalog.regexp_replace(v_name, '\s+\S*$', '')), '');
    if v_name is null or pg_catalog.char_length(v_name) < 6 then
      v_name := pg_catalog.left(v_full, v_room);
    end if;
  end if;
  v_info := pg_catalog.left(pg_catalog.nullif(pg_catalog.concat_ws(' · ', pg_catalog.nullif(v_name, ''), v_tail), ''), 40);
  insert into public.notifications(user_id, kind, ref_id, info)
  select p.user_id, 'provider_new_order', new.id, v_info
  from public.providers p
  where p.id = new.provider_id and p.user_id is not null and p.approved and p.active and not p.is_test;
  return null;
end $$;
