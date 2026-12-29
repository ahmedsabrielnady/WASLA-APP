-- A merchant adds his own products from his phone, one after another, and nothing goes public until he
-- marks it available. A store that was hidden for having no products must still be able to add them:
-- hiding it was what took the only road away.

create or replace function public.merchant_add_product(p_name text, p_category text, p_price integer, p_stock integer)
returns table(out_id integer, out_category text)
language plpgsql security definer set search_path to 'public' as $function$
declare v_uid uuid := auth.uid(); v_pid uuid; v_name text := trim(coalesce(p_name,''));
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  -- Approved and real is enough. The store itself may be hidden right now: that is exactly the merchant
  -- who needs to add his first product, and hiding the store must never lock him out of doing it.
  select p.id into v_pid from public.providers p join public.profiles pr on pr.id = p.user_id
   where p.user_id = v_uid and p.kind = 'merchant' and p.approved and not p.is_test and pr.role = 'merchant' limit 1;
  if v_pid is null then raise exception 'حساب التاجر غير معتمد' using errcode = '42501'; end if;
  if length(v_name) < 2 or length(v_name) > 120 then raise exception 'اسم المنتج غير صالح' using errcode = '22023'; end if;
  if p_category is null or p_category not in ('market','food','supplies') then raise exception 'تصنيف غير صالح' using errcode = '22023'; end if;
  if p_price is null or p_price < 1 or p_price > 100000 then raise exception 'السعر غير صالح' using errcode = '22023'; end if;
  if p_stock is null or p_stock < 0 or p_stock > 10000 then raise exception 'المخزون غير صالح' using errcode = '22023'; end if;
  if (select count(*) from public.products where merchant_id = v_pid) >= 10000 then raise exception 'وصلت للحد الأقصى للمنتجات' using errcode = '53400'; end if;
  -- Hidden on arrival. The customer sees it only after the merchant marks it available.
  return query insert into public.products (merchant_id, name, price_egp, stock, active, category)
    values (v_pid, v_name, p_price, p_stock, false, p_category) returning id, category;
end $function$;

revoke all on function public.merchant_add_product(text,text,integer,integer) from public, anon;
grant execute on function public.merchant_add_product(text,text,integer,integer) to authenticated;

-- A photo the merchant takes with his phone. Public read because a shop window is public; writing stays
-- inside the merchant's own folder, named by his provider id.
insert into storage.buckets (id, name, public)
values ('product-photos', 'product-photos', true)
on conflict (id) do update set public = true;

drop policy if exists product_photos_insert on storage.objects;
create policy product_photos_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'product-photos'
  and exists (
    select 1 from public.providers p
    where p.user_id = auth.uid() and p.kind = 'merchant'
      and (storage.foldername(name))[1] = p.id::text
  )
);

drop policy if exists product_photos_update on storage.objects;
create policy product_photos_update on storage.objects for update to authenticated
using (
  bucket_id = 'product-photos'
  and exists (
    select 1 from public.providers p
    where p.user_id = auth.uid() and p.kind = 'merchant'
      and (storage.foldername(name))[1] = p.id::text
  )
);

drop policy if exists product_photos_delete on storage.objects;
create policy product_photos_delete on storage.objects for delete to authenticated
using (
  bucket_id = 'product-photos'
  and exists (
    select 1 from public.providers p
    where p.user_id = auth.uid() and p.kind = 'merchant'
      and (storage.foldername(name))[1] = p.id::text
  )
);
