-- Customer order cards must show the product name even after the product sells out.
-- Products with stock = 0 are hidden by the products read policy, so reading the name from
-- public.products at card time fails for exactly the orders that matter (sold-out items).
-- Snapshot the name on the order row when the order is created instead.

alter table public.orders add column if not exists product_name text;

create or replace function public.orders_snapshot_product_name() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.product_name is null and new.product_id is not null then
    select p.name into new.product_name from public.products p where p.id = new.product_id;
  end if;
  return new;
end $$;

drop trigger if exists orders_snapshot_product_name on public.orders;
create trigger orders_snapshot_product_name before insert on public.orders
for each row execute function public.orders_snapshot_product_name();

-- Backfill existing rows with the product name as it stands today (names are the merchant's
-- own text; nothing is invented). Rows whose product was deleted stay null and keep the
-- generic label on the card.
update public.orders o
set product_name = p.name
from public.products p
where o.product_id = p.id and o.product_name is null;

-- Rollback:
--   drop trigger if exists orders_snapshot_product_name on public.orders;
--   drop function if exists public.orders_snapshot_product_name();
--   alter table public.orders drop column if exists product_name;
