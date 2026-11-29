-- wasla-test ONLY. Draft, not a production migration. Extends _import_products with optional columns:
-- sold_by ('unit'|'weight'), weight_step_g (50..5000), options (array validated by valid_product_options).
-- For weight rows `stock` is grams (up to 1000000), price is per kg. Files without these keys behave exactly as before.
create or replace function public._import_products(p_merchant uuid, p_rows jsonb, p_commit boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; v_name text; v_aisle text; v_cat text; v_price numeric; v_stock numeric; v_unit text; v_bc text; v_img text;
  v_exist record; v_msg text; v_warn text; v_status text; v_seen text[] := '{}'; v_key text;
  v_sold text; v_step integer; v_opts jsonb; v_sale boolean;
  v_out jsonb := '[]'::jsonb; v_new int := 0; v_upd int := 0; v_err int := 0; v_wrn int := 0; v_total int; v_have int;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'الملف فاضي أو غير صالح' using errcode = '22023'; end if;
  v_total := jsonb_array_length(p_rows);
  if v_total = 0 or v_total > 2000 then raise exception 'عدد الصفوف لازم يكون من 1 إلى 2000 في المرة' using errcode = '22023'; end if;
  select count(*) into v_have from public.products where merchant_id = p_merchant;
  for r in select e.value as j, e.ordinality as n from jsonb_array_elements(p_rows) with ordinality e loop
    v_msg := null; v_warn := null; v_status := null;
    v_name := pg_catalog.btrim(coalesce(r.j->>'name',''));
    v_bc := nullif(pg_catalog.btrim(coalesce(r.j->>'barcode','')),'');
    v_unit := nullif(pg_catalog.btrim(coalesce(r.j->>'unit','')),'');
    v_img := nullif(pg_catalog.btrim(coalesce(r.j->>'image_url','')),'');
    v_aisle := public.product_aisle_code(r.j->>'aisle');
    v_cat := case pg_catalog.lower(pg_catalog.btrim(coalesce(r.j->>'category','market')))
      when 'market' then 'market' when 'ماركت' then 'market' when '' then 'market'
      when 'supplies' then 'supplies' when 'مستلزمات طبية' then 'supplies' else null end;
    v_sale := (r.j ? 'sold_by') or (r.j ? 'weight_step_g') or (r.j ? 'options');
    v_sold := coalesce(nullif(pg_catalog.btrim(coalesce(r.j->>'sold_by','')),''), 'unit');
    v_step := 250; v_opts := '[]'::jsonb;
    begin v_price := nullif(pg_catalog.btrim(coalesce(r.j->>'price','')),'')::numeric; exception when others then v_price := null; v_msg := 'السعر مش رقم'; end;
    begin v_stock := nullif(pg_catalog.btrim(coalesce(r.j->>'stock','')),'')::numeric; exception when others then v_stock := null; v_msg := coalesce(v_msg,'المخزون مش رقم'); end;
    begin v_step := coalesce(nullif(pg_catalog.btrim(coalesce(r.j->>'weight_step_g','')),'')::integer, 250); exception when others then v_msg := coalesce(v_msg,'خطوة الوزن لازم رقم صحيح'); end;
    if r.j ? 'options' then
      if jsonb_typeof(r.j->'options') = 'array' then v_opts := r.j->'options';
      else v_msg := coalesce(v_msg,'الخيارات غير مفهومة. اكتبها هكذا: المقاس: S|M|L ; اللون: أبيض|أسود'); end if;
    end if;
    if v_msg is null then
      if char_length(v_name) < 2 or char_length(v_name) > 120 then v_msg := 'الاسم من 2 إلى 120 حرف';
      elsif v_cat is null then v_msg := 'التصنيف لازم ماركت أو مستلزمات طبية';
      elsif v_aisle is null then v_msg := 'القسم غير معروف (استخدم قسم من القائمة)';
      elsif v_price is null or v_price < 1 or v_price > 100000 then v_msg := 'السعر من 1 إلى 100000 جنيه';
      elsif v_price <> trunc(v_price) then v_msg := 'السعر لازم جنيه صحيح (النظام الحالي لا يدعم القروش)';
      elsif v_sold not in ('unit','weight') then v_msg := 'طريقة البيع لازم وحدة أو وزن';
      elsif v_step not between 50 and 5000 then v_msg := 'خطوة الوزن من 50 إلى 5000 جرام';
      elsif not public.valid_product_options(v_opts) then v_msg := 'الخيارات غير صالحة (حد أقصى 4 مجموعات و12 خيار، والاسم حتى 30 حرف)';
      elsif v_stock is null or v_stock < 0 or v_stock > (case when v_sold = 'weight' then 1000000 else 10000 end) or v_stock <> trunc(v_stock) then
        v_msg := case when v_sold = 'weight' then 'المخزون بالجرام، عدد صحيح من 0 إلى 1000000' else 'المخزون عدد صحيح من 0 إلى 10000' end;
      elsif v_bc is not null and v_bc !~ '^[0-9A-Za-z\-]{3,32}$' then v_msg := 'الباركود غير صالح (3 إلى 32 حرف أو رقم)';
      elsif v_img is not null and (v_img !~ '^https://' or char_length(v_img) > 500) then v_msg := 'رابط الصورة لازم يبدأ بـ https';
      elsif v_unit is not null and char_length(v_unit) > 30 then v_msg := 'الوحدة طويلة';
      end if;
    end if;
    if v_msg is null and v_sold = 'weight' then v_unit := 'كجم'; end if;
    if v_msg is null then
      v_key := coalesce('b:'||v_bc, 'n:'||pg_catalog.lower(v_name));
      if v_key = any(v_seen) then v_msg := 'مكرر داخل الملف (نفس الباركود أو الاسم)'; else v_seen := v_seen || v_key; end if;
    end if;
    if v_msg is null then
      select id, price_egp into v_exist from public.products
       where merchant_id = p_merchant and ((v_bc is not null and barcode = v_bc) or (v_bc is null and pg_catalog.lower(pg_catalog.btrim(name)) = pg_catalog.lower(v_name))) limit 1;
      if found then
        v_status := 'update';
        if v_exist.price_egp > 0 and abs(v_price - v_exist.price_egp) / v_exist.price_egp > 0.5 then v_warn := 'السعر اتغير أكتر من 50% (كان ' || v_exist.price_egp || ')'; end if;
        if p_commit then update public.products set name = v_name, price_egp = v_price, stock = v_stock, category = v_cat, aisle = v_aisle, unit = v_unit, image_url = coalesce(v_img, image_url), barcode = coalesce(v_bc, barcode), active = true,
          sold_by = case when v_sale then v_sold else sold_by end, weight_step_g = case when v_sale then v_step else weight_step_g end, options = case when v_sale then v_opts else options end
          where id = v_exist.id; end if;
        v_upd := v_upd + 1;
      else
        v_status := 'new'; v_have := v_have + 1;
        if v_have > 10000 then v_msg := 'تعدى الحد الأقصى 10000 منتج للتاجر'; v_have := v_have - 1; v_status := null;
        else
          if v_price > 5000 then v_warn := 'سعر مرتفع، راجعه'; end if;
          if p_commit then insert into public.products (merchant_id, name, price_egp, stock, active, category, aisle, unit, barcode, image_url, sold_by, weight_step_g, options) values (p_merchant, v_name, v_price, v_stock, true, v_cat, v_aisle, v_unit, v_bc, v_img, v_sold, v_step, v_opts); end if;
          v_new := v_new + 1;
        end if;
      end if;
    end if;
    if v_msg is not null then v_err := v_err + 1; v_status := 'error'; end if;
    if v_warn is not null then v_wrn := v_wrn + 1; end if;
    if v_status = 'error' or v_warn is not null then v_out := v_out || jsonb_build_object('n', r.n, 'status', v_status, 'msg', coalesce(v_msg, v_warn)); end if;
  end loop;
  if p_commit and v_err > 0 then raise exception 'في % صف فيه أخطاء، صلحها الأول', v_err using errcode = '22023'; end if;
  return jsonb_build_object('total', v_total, 'new', v_new, 'update', v_upd, 'errors', v_err, 'warnings', v_wrn, 'committed', p_commit, 'rows', v_out);
end $$;
revoke all on function public._import_products(uuid, jsonb, boolean) from public, anon, authenticated;
