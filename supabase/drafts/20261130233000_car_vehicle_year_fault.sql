x- DRAFT, not applied to production. Minimum vehicle identification for car orders:
-- model year and a free-text fault description, next to the make/model/plate/color already
-- captured by 20261126000000_order_locations.sql.
-- Applied to the TEST project only.

alter table public.order_vehicle_details add column if not exists year int;
alter table public.order_vehicle_details add column if not exists fault text;
alter table public.order_vehicle_details drop constraint if exists order_vehicle_details_year_check;
alter table public.order_vehicle_details add constraint order_vehicle_details_year_check
  check (year is null or (year between 1950 and 2100));
alter table public.order_vehicle_details drop constraint if exists order_vehicle_details_fault_check;
alter table public.order_vehicle_details add constraint order_vehicle_details_fault_check
  check (fault is null or char_length(fault) between 2 and 300);

-- The old four-argument signature is replaced so a single function handles both fields.
drop function if exists public.save_order_vehicle(uuid, text, text, text, text);
create function public.save_order_vehicle(p_order uuid, p_make text, p_model text, p_plate text, p_color text,
                                          p_year int default null, p_fault text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode='42501'; end if;
  if not exists (select 1 from public.orders where id = p_order and customer_id = v_uid and sector = 'car' and status in ('new','quoted','confirmed')) then
    raise exception 'طلب السيارة غير موجود أو لا يمكن تعديله الآن' using errcode='42501'; end if;
  if p_year is not null and (p_year < 1950 or p_year > 2100) then raise exception 'سنة الموديل غير صالحة' using errcode='22023'; end if;
  insert into public.order_vehicle_details(order_id, make, model, plate, color, year, fault)
  values (p_order, trim(p_make), trim(p_model), upper(trim(p_plate)), nullif(trim(coalesce(p_color,'')),''),
          p_year, nullif(trim(coalesce(p_fault,'')),''))
  on conflict (order_id) do update set make = excluded.make, model = excluded.model, plate = excluded.plate,
    color = excluded.color, year = excluded.year, fault = excluded.fault;
end $$;

-- The assigned provider (and staff) read the year and fault with the rest of the vehicle details.
drop function if exists public.provider_get_order_location(uuid);
create function public.provider_get_order_location(p_order uuid)
returns table(out_lat double precision, out_lng double precision, out_landmark text, out_address text, out_customer_phone text,
              out_vehicle_make text, out_vehicle_model text, out_vehicle_plate text, out_vehicle_color text,
              out_vehicle_year int, out_vehicle_fault text)
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_me uuid;
begin
  if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode='42501'; end if;
  select id into v_me from public.providers where user_id = v_uid and approved and active;
  if v_me is null and not coalesce(public.is_staff(), false) then raise exception 'غير مصرح' using errcode='42501'; end if;
  if not exists (select 1 from public.orders o where o.id = p_order and o.status not in ('done','cancelled')
                 and (o.provider_id = v_me or coalesce(public.is_staff(), false))) then
    raise exception 'لا يوجد طلب نشط مسند إليك' using errcode='42501'; end if;
  return query
    select l.lat, l.lng, l.landmark, o.address, l.contact_phone, v.make, v.model, v.plate, v.color, v.year, v.fault
    from public.orders o
    join public.order_locations l on l.order_id = o.id
    left join public.order_vehicle_details v on v.order_id = o.id
    where o.id = p_order;
end $$;

-- Rollback (TEST): restore the four-argument save_order_vehicle and the previous
-- provider_get_order_location from 20261126000000_order_locations.sql, then
--   alter table public.order_vehicle_details drop column if exists fault, drop column if exists year;
