-- Duplicate-order guard: one customer, one product, the same quantity/weight and the same choices
-- inside two minutes is one order. A repeat is refused with the first order's number.
CREATE OR REPLACE FUNCTION public.place_cart_order(p_lines jsonb, p_address text, p_notes text DEFAULT NULL::text, p_source text DEFAULT 'web'::text)
 RETURNS TABLE(out_cart uuid, out_order_id uuid, out_ref text, out_merchant uuid, out_total integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); v_cart uuid := gen_random_uuid(); v_recent int; v_n int; r record; v_p public.products%rowtype;
  v_total int; v_id uuid; v_ref text; v_src text := case when p_source in ('web','app') then p_source else 'web' end;
  g jsonb; v_dup text; v_vgroup text; v_vchoice text; v_vstock int; v_choice text; v_delta int; v_sum text; v_opts jsonb; v_qty int; v_w int; v_unit int; v_note text; k text;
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
  -- منع التكرار: نفس العميل + نفس المنتج + نفس الكمية/الوزن + نفس الاختيارات خلال دقيقتين
  for r in select (e.v->>'product')::int as pid, e.v as line from jsonb_array_elements(p_lines) with ordinality e(v, ord) loop
    v_dup := null;
    select o.ref into v_dup
      from public.orders o
     where o.customer_id = v_uid
       and o.product_id = r.pid
       and o.created_at > now() - interval '2 minutes'
       and o.status not ilike '%cancel%'
       and o.status not in ('rejected','declined')
       and coalesce(o.quantity,1) = coalesce(nullif(r.line->>'qty','')::int, 1)
       and coalesce(o.weight_g,-1) = coalesce(nullif(r.line->>'weight_g','')::int, -1)
       and coalesce(o.line_options,'{}'::jsonb) = coalesce(case when jsonb_typeof(r.line->'options') = 'object' then r.line->'options' end, '{}'::jsonb)
     order by o.created_at desc
     limit 1;
    if v_dup is not null then
      raise exception 'طلبك اتبعت خلاص — رقم الطلب %', v_dup;
    end if;
  end loop;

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

CREATE OR REPLACE FUNCTION public.place_product_order(p_product integer, p_qty integer, p_address text, p_notes text DEFAULT NULL::text, p_source text DEFAULT 'web'::text)
 RETURNS TABLE(out_order_id uuid, out_ref text, out_total integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid(); v_p public.products%rowtype; v_total int; v_id uuid; v_ref text;
  v_recent int; v_dup text; v_src text := case when p_source in ('web','app') then p_source else 'web' end;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if not (exists (select 1 from public.consents where user_id = v_uid and kind = 'terms')
      and exists (select 1 from public.consents where user_id = v_uid and kind = 'privacy')) then
    raise exception 'لازم توافق على الشروط وسياسة الخصوصية الأول' using errcode = '42501';
  end if;
  if p_qty is null or p_qty < 1 or p_qty > 20 then raise exception 'الكمية لازم تكون من 1 لـ 20' using errcode = '22023'; end if;
  select count(*) into v_recent from public.orders where customer_id = v_uid and created_at > now() - interval '10 minutes';
  if v_recent >= 5 then raise exception 'طلبات كتير في وقت قصير، استنى شوية' using errcode = '53400'; end if;

  select o.ref into v_dup
    from public.orders o
   where o.customer_id = v_uid
     and o.product_id = p_product
     and coalesce(o.quantity,1) = p_qty
     and o.created_at > now() - interval '2 minutes'
     and o.status not ilike '%cancel%'
     and o.status not in ('rejected','declined')
   order by o.created_at desc
   limit 1;
  if v_dup is not null then
    raise exception 'طلبك اتبعت خلاص — رقم الطلب %', v_dup;
  end if;

  select * into v_p from public.products where id = p_product for update;
  if not found or not v_p.active then raise exception 'المنتج ده مش متاح' using errcode = '22023'; end if;
  if v_p.stock < p_qty then raise exception 'الكمية المطلوبة مش متوفرة' using errcode = '22023'; end if;

  v_total := coalesce(v_p.discount_price_egp, v_p.price_egp) * p_qty;
  update public.products set stock = stock - p_qty where id = p_product;

  insert into public.orders (customer_id, provider_id, sector, item_id, product_id, quantity, address, notes, price_egp, deposit_egp, source)
  values (v_uid, v_p.merchant_id, 'store', null, p_product, p_qty, trim(p_address), nullif(trim(coalesce(p_notes,'')),''), v_total, 0, v_src)
  returning id, ref into v_id, v_ref;

  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (v_id, v_uid, null, 'new', 'تم استلام طلب المنتج');
  return query select v_id, v_ref, v_total;
end $function$;

