-- One call for a location fix: which zone and delivery area the point falls in (from the platform's own zone polygon
-- and area list), plus the signed-in customer's own nearest saved address within 150 m (an earlier order or delivery
-- at the same place). Nothing is guessed: a value that cannot be determined comes back null.
create or replace function public.locate_point(p_lat double precision, p_lng double precision)
returns table(out_zone text, out_area text, out_saved_address text, out_saved_landmark text)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_zone text; v_area text; v_addr text; v_mark text; v_n int;
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    return query select null::text, null::text, null::text, null::text; return;
  end if;
  v_zone := public.delivery_zone_for_point(p_lat, p_lng);
  -- The area name is only given inside the owner-drawn zone, and only when exactly one active area sits in it.
  -- Outside the zone the point could be anywhere, so no area is named.
  if v_zone = 'inside' then
    select count(*) into v_n from public.delivery_areas where active and zone = v_zone;
    if v_n = 1 then select name into v_area from public.delivery_areas where active and zone = v_zone; end if;
  end if;
  if v_uid is not null then
    select s.addr, s.mark into v_addr, v_mark from (
      select o.address as addr, l.landmark as mark, o.created_at as at,
        6371000 * 2 * asin(sqrt(least(1, power(sin(radians(l.lat - p_lat) / 2), 2) + cos(radians(p_lat)) * cos(radians(l.lat)) * power(sin(radians(l.lng - p_lng) / 2), 2)))) as dist
      from public.order_locations l join public.orders o on o.id = l.order_id where o.customer_id = v_uid and coalesce(o.address, '') <> ''
      union all
      select d.dropoff_address, null, d.created_at,
        6371000 * 2 * asin(sqrt(least(1, power(sin(radians(l.dropoff_lat - p_lat) / 2), 2) + cos(radians(p_lat)) * cos(radians(l.dropoff_lat)) * power(sin(radians(l.dropoff_lng - p_lng) / 2), 2))))
      from public.delivery_request_locations l join public.delivery_requests d on d.id = l.request_id where d.customer_id = v_uid
    ) s where s.dist <= 150 order by s.dist, s.at desc limit 1;
  end if;
  return query select v_zone, v_area, v_addr, v_mark;
end $$;
revoke all on function public.locate_point(double precision, double precision) from public;
grant execute on function public.locate_point(double precision, double precision) to anon, authenticated;
