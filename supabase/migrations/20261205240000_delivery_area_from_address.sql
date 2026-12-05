-- The courier's offer says the area, and the area comes from the customer's own address text.
-- The last comma-separated part of an Egyptian address is the neighbourhood or town, so that is what a
-- courier gets before claiming; the street stays out of the offer. Nothing changes in the customer form
-- and nothing is added to orders.

create or replace function public.delivery_request_area_from_address()
returns trigger language plpgsql set search_path = '' as $$
declare v_addr text; v_parts text[]; v_last text;
begin
  if new.area is not null and pg_catalog.btrim(new.area) <> '' then return new; end if;
  v_addr := pg_catalog.btrim(coalesce(new.dropoff_address, ''));
  if v_addr = '' then return new; end if;
  v_parts := pg_catalog.regexp_split_to_array(v_addr, '[,،]');
  v_last := pg_catalog.btrim(v_parts[pg_catalog.array_upper(v_parts, 1)]);
  if v_last is null or v_last = '' then v_last := v_addr; end if;
  new.area := pg_catalog.left(v_last, 60);
  return new;
end $$;

drop trigger if exists delivery_requests_area_from_address on public.delivery_requests;
create trigger delivery_requests_area_from_address
  before insert on public.delivery_requests
  for each row execute function public.delivery_request_area_from_address();
