x- DRAFT, not applied to production. Vehicle details for car orders, readable without a saved location.
-- Only the order's own customer, its assigned provider, or staff get a row back.
-- Applied to the TEST project only.

create or replace function public.get_order_vehicles(p_orders uuid[])
returns table(order_id uuid, make text, model text, plate text, color text, year int, fault text)
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_me uuid; v_staff boolean;
begin
  if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode='42501'; end if;
  select id into v_me from public.providers where user_id = v_uid and approved and active;
  v_staff := coalesce(public.is_staff(), false);
  return query
    select v.order_id, v.make, v.model, v.plate, v.color, v.year, v.fault
    from public.order_vehicle_details v
    join public.orders o on o.id = v.order_id
    where v.order_id = any(p_orders)
      and (o.customer_id = v_uid or (v_me is not null and o.provider_id = v_me) or v_staff);
end $$;
grant execute on function public.get_order_vehicles(uuid[]) to authenticated;

-- Rollback: drop function if exists public.get_order_vehicles(uuid[]);
-- Requires 20261130233000_car_vehicle_year_fault.sql (year and fault columns).
