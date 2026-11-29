-- wasla-test ONLY. Applied on TEST 2026-11-29. Owner merchant or staff sets a product's aisle (validated by product_aisle_code).
create or replace function public.set_product_aisle(p_product integer, p_aisle text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); v_p public.products%rowtype; v_code text;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select * into v_p from public.products where id = p_product for update;
  if not found then raise exception 'المنتج غير موجود' using errcode = '22023'; end if;
  if not (exists (select 1 from public.providers m where m.id = v_p.merchant_id and m.user_id = v_uid)
       or exists (select 1 from public.profiles pr where pr.id = v_uid and pr.role in ('admin','staff'))) then
    raise exception 'غير مصرح' using errcode = '42501'; end if;
  if coalesce(btrim(p_aisle),'') = '' then v_code := null;
  else v_code := public.product_aisle_code(p_aisle);
    if v_code is null then raise exception 'القسم غير صالح' using errcode = '22023'; end if;
  end if;
  update public.products set aisle = v_code where id = p_product;
end $$;
revoke all on function public.set_product_aisle(integer,text) from public, anon;
grant execute on function public.set_product_aisle(integer,text) to authenticated;
