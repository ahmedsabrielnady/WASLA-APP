-- wasla-test ONLY. Draft, not a production migration. Not applied to production.
-- Per-choice stock ("variant stock"), for example stock per size. It lives inside products.options:
--   {"label":"المقاس","required":true,"choices":[{"label":"S","stock":5},{"label":"M","stock":3},{"label":"L","stock":0}]}
-- Rules: unit products only; at most one group per product carries stock; when a group carries stock every choice in it must.
-- products.stock is then always the sum of the choice stocks (a trigger recomputes it), so listings, RLS and the old
-- stock checks keep working and a direct stock edit cannot drift from the sizes. place_cart_order checks and deducts the
-- chosen size under the same row lock it already takes. Products without choice stock behave exactly as before.

create or replace function public.group_has_stock(g jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(g->'choices') = 'array' and jsonb_array_length(g->'choices') > 0
     and not exists (select 1 from jsonb_array_elements(g->'choices') c where not (c ? 'stock'))
$$;

create or replace function public.options_with_choice_stock(p_options jsonb, p_group text, p_choice text, p_stock integer) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(
    case when x->>'label' = p_group then jsonb_set(x, '{choices}', (
      select jsonb_agg(case when c->>'label' = p_choice then jsonb_set(c, '{stock}', to_jsonb(p_stock)) else c end order by o2)
      from jsonb_array_elements(x->'choices') with ordinality t(c, o2))) else x end order by o1), '[]'::jsonb)
  from jsonb_array_elements(p_options) with ordinality u(x, o1)
$$;

create or replace function public.valid_product_options(p jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare g jsonb; c jsonb; labels text[] := '{}'; stock_groups int := 0; with_stock int; total int;
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 4 then return false; end if;
  for g in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(g) <> 'object' or jsonb_typeof(g->'label') <> 'string' or char_length(g->>'label') not between 1 and 30
       or jsonb_typeof(g->'choices') <> 'array' or jsonb_array_length(g->'choices') not between 1 and 12
       or (g ? 'required' and jsonb_typeof(g->'required') <> 'boolean') then return false; end if;
    if (g->>'label') = any(labels) then return false; end if;
    labels := labels || (g->>'label');
    with_stock := 0; total := 0;
    for c in select * from jsonb_array_elements(g->'choices') loop
      total := total + 1;
      if jsonb_typeof(c) <> 'object' or jsonb_typeof(c->'label') <> 'string' or char_length(c->>'label') not between 1 and 30
         or (c ? 'delta_egp' and (jsonb_typeof(c->'delta_egp') <> 'number' or (c->>'delta_egp') !~ '^[0-9]{1,6}$'))
         or (c ? 'stock' and (jsonb_typeof(c->'stock') <> 'number' or (c->>'stock') !~ '^[0-9]{1,5}$')) then return false; end if;
      if c ? 'stock' then with_stock := with_stock + 1; end if;
    end loop;
    if with_stock > 0 then
      if with_stock <> total then return false; end if;
      stock_groups := stock_groups + 1;
    end if;
    if (select count(distinct x->>'label') from jsonb_array_elements(g->'choices') x) <> jsonb_array_length(g->'choices') then return false; end if;
  end loop;
  return stock_groups <= 1;
end $$;

-- Which group (if any) carries stock, and the total across its choices.
create or replace function public.variant_stock_total(p_options jsonb) returns integer
language sql immutable set search_path = '' as $$
  select (select sum((c->>'stock')::int)::int from jsonb_array_elements(g->'choices') c)
  from jsonb_array_elements(coalesce(p_options, '[]'::jsonb)) g
  where public.group_has_stock(g) limit 1
$$;

create or replace function public.products_variant_stock_sync() returns trigger
language plpgsql set search_path = '' as $$
declare v_total integer;
begin
  v_total := public.variant_stock_total(new.options);
  if v_total is not null then
    if new.sold_by = 'weight' then raise exception 'المخزون بالمقاس للمنتجات بالقطعة فقط' using errcode = '22023'; end if;
    new.stock := least(v_total, 1000000);
  end if;
  return new;
end $$;
drop trigger if exists products_variant_stock_sync on public.products;
create trigger products_variant_stock_sync before insert or update of options, stock, sold_by on public.products
  for each row execute function public.products_variant_stock_sync();

create or replace function public.place_cart_order(p_lines jsonb, p_address text, p_notes text default null, p_source text default 'web')
returns table(out_cart uuid, out_order_id uuid, out_ref text, out_merchant uuid, out_total integer)
language plpgsql security definer set search_path to 'public' as $function$
declare v_uid uuid := auth.uid(); v_cart uuid := gen_random_uuid(); v_recent int; v_n int; r record; v_p public.products%rowtype;
  v_total int; v_id uuid; v_ref text; v_src text := case when p_source in ('web','app') then p_source else 'web' end;
  g jsonb; v_vgroup text; v_vchoice text; v_vstock int; v_choice text; v_delta int; v_sum text; v_opts jsonb; v_qty int; v_w int; v_unit int; v_note text; k text;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if not (exists (select 1 from public.consents where user_id = v_uid and kind = 'terms')
      and exists (select 1 from public.consents where user_id = v_uid and kind = 'privacy')) then
    raise exception 'لازم توافق على الشروط وسياسة الخصوصية الأول' using errcode = '42501'; end if;
  if p_address is null or length(trim(p_address)) < 5 then raise exception 'العنوان مطلوب' using errcode = '22023'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'السلة غير صالحة' using errcode = '22023'; end if;
  v_n := jsonb_array_length(p_lines);
  if v_n < 1 or v_n > 10 then raise exception 'السلة من 1 إلى 10 أصناف' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) e
             where jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'product') <> 'number' or (e->>'product') !~ '^[0-9]{1,9}$'
                or (e ? 'qty' and (jsonb_typeof(e->'qty') <> 'number' or (e->>'qty') !~ '^[0-9]{1,3}$'))
                or (e ? 'weight_g' and (jsonb_typeof(e->'weight_g') <> 'number' or (e->>'weight_g') !~ '^[0-9]{2,5}$'))
                or (e ? 'options' and jsonb_typeof(e->'options') <> 'object')
                or (e ? 'note' and (jsonb_typeof(e->'note') <> 'string' or char_length(e->>'note') > 60))) then
    raise exception 'السلة غير صالحة' using errcode = '22023'; end if;
  if (select count(distinct pr.category) from public.products pr where pr.id in (select (e->>'product')::int from jsonb_array_elements(p_lines) e)) > 1 then
    raise exception 'السلة لازم تكون من قسم واحد' using errcode = '22023'; end if;
  select count(*) into v_recent from public.orders where customer_id = v_uid and created_at > now() - interval '10 minutes';
  if v_recent + v_n > 20 then raise exception 'طلبات كتير في وقت قصير، استنى شوية' using errcode = '53400'; end if;
  for r in select (e.v->>'product')::int as pid, e.v as line from jsonb_array_elements(p_lines) with ordinality e(v, ord) order by 1, e.ord loop
    select * into v_p from public.products where id = r.pid for update;
    if not found or not v_p.active or v_p.category not in ('market','food','supplies') then raise exception 'منتج في السلة مش متاح' using errcode = '22023'; end if;
    if not exists (select 1 from public.providers m where m.id = v_p.merchant_id and m.kind = 'merchant' and m.approved and m.active and not m.is_test) then
      raise exception 'منتج في السلة مش متاح' using errcode = '22023'; end if;
    if exists (select 1 from public.providers m where m.id = v_p.merchant_id and m.user_id = v_uid) then
      raise exception 'لا يمكن طلب منتج من حسابك' using errcode = '42501'; end if;
    -- options: every key must be a defined group, every required group must be chosen, every choice must be defined
    v_vgroup := null; v_vchoice := null; v_vstock := null;
    v_delta := 0; v_sum := ''; v_opts := coalesce(r.line->'options', '{}'::jsonb);
    for k in select jsonb_object_keys(v_opts) loop
      if not exists (select 1 from jsonb_array_elements(v_p.options) x where x->>'label' = k) then raise exception 'اختيار غير صالح للمنتج' using errcode = '22023'; end if;
    end loop;
    for g in select * from jsonb_array_elements(v_p.options) loop
      v_choice := v_opts->>(g->>'label');
      if v_choice is null then
        if coalesce((g->>'required')::boolean, false) or public.group_has_stock(g) then raise exception 'اختار % للمنتج %', g->>'label', v_p.name using errcode = '22023'; end if;
        continue;
      end if;
      if not exists (select 1 from jsonb_array_elements(g->'choices') c where c->>'label' = v_choice) then raise exception 'اختيار غير صالح للمنتج' using errcode = '22023'; end if;
      if public.group_has_stock(g) then
        v_vgroup := g->>'label'; v_vchoice := v_choice;
        v_vstock := (select (c->>'stock')::int from jsonb_array_elements(g->'choices') c where c->>'label' = v_choice);
      end if;
      v_delta := v_delta + coalesce((select (c->>'delta_egp')::int from jsonb_array_elements(g->'choices') c where c->>'label' = v_choice), 0);
      v_sum := v_sum || case when v_sum = '' then '' else '، ' end || (g->>'label') || ': ' || v_choice;
    end loop;
    v_unit := coalesce(v_p.discount_price_egp, v_p.price_egp) + v_delta;
    v_note := nullif(trim(coalesce(r.line->>'note','')), '');
    if v_p.sold_by = 'weight' then
      if r.line ? 'qty' or not (r.line ? 'weight_g') then raise exception 'الوزن مطلوب للمنتج %', v_p.name using errcode = '22023'; end if;
      v_w := (r.line->>'weight_g')::int;
      if v_w < v_p.weight_step_g or v_w > 20000 or v_w % v_p.weight_step_g <> 0 then raise exception 'الوزن لازم يكون من مضاعفات % جرام (حتى 20 كجم)', v_p.weight_step_g using errcode = '22023'; end if;
      if v_p.stock < v_w then raise exception 'الكمية المطلوبة من % مش متوفرة', v_p.name using errcode = '22023'; end if;
      v_total := round(v_unit::numeric * v_w / 1000)::int;
      v_qty := 1;
      update public.products set stock = stock - v_w where id = r.pid;
      v_sum := 'الوزن: ' || (case when v_w % 1000 = 0 then (v_w/1000)::text || ' كجم' else v_w::text || ' جرام' end) || case when v_sum = '' then '' else ' · ' || v_sum end;
    else
      if r.line ? 'weight_g' or not (r.line ? 'qty') then raise exception 'الكمية مطلوبة للمنتج %', v_p.name using errcode = '22023'; end if;
      v_qty := (r.line->>'qty')::int; v_w := null;
      if v_qty < 1 or v_qty > 20 then raise exception 'الكمية لازم تكون من 1 لـ 20' using errcode = '22023'; end if;
      if v_p.stock < v_qty then raise exception 'الكمية المطلوبة من % مش متوفرة', v_p.name using errcode = '22023'; end if;
      v_total := v_unit * v_qty;
      if v_vgroup is not null then
        if v_vstock < v_qty then raise exception 'المقاس % من % مش متوفر بالكمية دي', v_vchoice, v_p.name using errcode = '22023'; end if;
        update public.products set options = public.options_with_choice_stock(options, v_vgroup, v_vchoice, v_vstock - v_qty), stock = stock - v_qty where id = r.pid;
      else
        update public.products set stock = stock - v_qty where id = r.pid;
      end if;
    end if;
    if v_note is not null then v_sum := v_sum || case when v_sum = '' then '' else ' · ' end || 'ملاحظة: ' || v_note; end if;
    insert into public.orders (customer_id, provider_id, sector, item_id, product_id, product_category, quantity, weight_g, line_options, address, notes, price_egp, deposit_egp, source, cart_id)
    values (v_uid, v_p.merchant_id, 'store', null, r.pid, v_p.category, v_qty, v_w, case when v_opts = '{}'::jsonb then null else v_opts end, trim(p_address),
      nullif(trim(concat_ws(' | ', nullif(v_sum,''), nullif(trim(coalesce(p_notes,'')),''))),''), v_total, 0, v_src, v_cart)
    returning id, ref into v_id, v_ref;
    insert into public.order_events (order_id, actor_id, from_status, to_status, note) values (v_id, v_uid, null, 'new', 'تم استلام طلب المنتج (سلة)');
    out_cart := v_cart; out_order_id := v_id; out_ref := v_ref; out_merchant := v_p.merchant_id; out_total := v_total;
    return next;
  end loop;
end $function$;

-- Rollback (TEST): restore the previous place_cart_order and valid_product_options from 20261129000500_weight_options.sql, then
--   drop trigger products_variant_stock_sync on public.products;
--   drop function public.products_variant_stock_sync(), public.variant_stock_total(jsonb), public.options_with_choice_stock(jsonb,text,text,integer), public.group_has_stock(jsonb);
-- Choice stock keys left inside options are ignored by the old code (it only reads label, required and delta_egp)
-- but valid_product_options of the old version rejects nothing extra, so no data change is needed.
