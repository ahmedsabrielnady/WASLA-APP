-- Founder's rule (2026-12-29): the first product a merchant marks «متاح للبيع» opens his store by itself,
-- on one condition: the provider is already approved. Every automatic opening is written down with its why.
create table if not exists public.provider_auto_open_log (
  id bigserial primary key,
  provider_id uuid not null references public.providers(id) on delete cascade,
  product_id bigint,
  opened_at timestamptz not null default now(),
  reason text not null
);

create or replace function public.provider_auto_open_on_first_product() returns trigger
language plpgsql security definer set search_path to '' as $function$
declare v_approved boolean; v_active boolean;
begin
  if new.active is not true then return new; end if;
  if tg_op = 'UPDATE' and old.active is true then return new; end if;
  select p.approved, p.active into v_approved, v_active from public.providers p where p.id = new.merchant_id;
  -- An unapproved provider stays closed: approval is the gate, not the product.
  if v_approved is not true or v_active is true then return new; end if;
  update public.providers set active = true where id = new.merchant_id;
  insert into public.provider_auto_open_log (provider_id, product_id, reason)
  values (new.merchant_id, new.id, 'أول صنف اتعلّم «متاح للبيع»: ' || coalesce(new.name, ''));
  return new;
end $function$;

drop trigger if exists products_auto_open_provider on public.products;
create trigger products_auto_open_provider
  after insert or update of active on public.products
  for each row execute function public.provider_auto_open_on_first_product();
