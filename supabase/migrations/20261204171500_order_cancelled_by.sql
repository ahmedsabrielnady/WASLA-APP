-- Who cancelled an order, so the customer is not told the merchant rejected something they cancelled themselves.
alter table public.orders add column if not exists cancelled_by text check (cancelled_by in ('customer','provider','staff'));

create or replace function public.orders_set_cancelled_by() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    new.cancelled_by := case
      when (select auth.uid()) is not null and (select auth.uid()) = new.customer_id then 'customer'
      when exists (select 1 from public.providers p where p.id = new.provider_id and p.user_id = (select auth.uid())) then 'provider'
      else 'staff' end;
  elsif new.status is distinct from 'cancelled' then
    new.cancelled_by := null;
  end if;
  return new;
end $$;
drop trigger if exists orders_cancelled_by on public.orders;
create trigger orders_cancelled_by before update on public.orders for each row execute function public.orders_set_cancelled_by();

update public.orders o set cancelled_by = 'customer'
 where o.status = 'cancelled' and o.cancelled_by is null
   and exists (select 1 from public.order_events e where e.order_id = o.id and e.to_status = 'cancelled' and e.actor_id = o.customer_id);
