-- Migration: PROD unification, group A (take TEST where TEST protects the customer) and group B (merges).
-- Owner decision 2026-12-25 20:02 EET. PROD stays the source except where TEST tells the customer the truth,
-- protects them from a wrong order, or guards data quality.

begin;

drop function if exists public.sector_availability();
-- A1) sectors tell the truth about what is actually available (PROD hardcoded every sector to true)
CREATE OR REPLACE FUNCTION public.sector_availability()
 RETURNS TABLE(sector text, available boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
                                                                                                                                                                                                                                                                                                                                  with live as (
                                                                                                                                                                                                                                                                                                                                      select p.id, p.kind, to_jsonb(p) as j
                                                                                                                                                                                                                                                                                                                                          from public.providers p
                                                                                                                                                                                                                                                                                                                                              where p.approved and p.active and not p.is_test
                                                                                                                                                                                                                                                                                                                                                ), covered as (
                                                                                                                                                                                                                                                                                                                                                    select si.sector
                                                                                                                                                                                                                                                                                                                                                        from public.service_items si
                                                                                                                                                                                                                                                                                                                                                            join public.provider_service_coverage c on c.service_item_id = si.id and c.active
                                                                                                                                                                                                                                                                                                                                                                join live l on l.id = c.provider_id
                                                                                                                                                                                                                                                                                                                                                                    where si.active and si.public_orderable
                                                                                                                                                                                                                                                                                                                                                                      )
                                                                                                                                                                                                                                                                                                                                                                        select 'food', exists (
                                                                                                                                                                                                                                                                                                                                                                            select 1 from public.products pr join live l on l.id = pr.merchant_id
                                                                                                                                                                                                                                                                                                                                                                                where pr.active and pr.category = 'food')
                                                                                                                                                                                                                                                                                                                                                                                  union all
                                                                                                                                                                                                                                                                                                                                                                                    select 'market', exists (
                                                                                                                                                                                                                                                                                                                                                                                        select 1 from public.products pr join live l on l.id = pr.merchant_id
                                                                                                                                                                                                                                                                                                                                                                                            where pr.active and pr.category = 'market')
                                                                                                                                                                                                                                                                                                                                                                                              union all
                                                                                                                                                                                                                                                                                                                                                                                                select 'shop', exists (
                                                                                                                                                                                                                                                                                                                                                                                                    select 1 from public.products pr join live l on l.id = pr.merchant_id
                                                                                                                                                                                                                                                                                                                                                                                                        where pr.active and pr.category = 'market')
                                                                                                                                                                                                                                                                                                                                                                                                          union all
                                                                                                                                                                                                                                                                                                                                                                                                            select 'delivery', exists (select 1 from live where kind = 'courier')
                                                                                                                                                                                                                                                                                                                                                                                                              union all
                                                                                                                                                                                                                                                                                                                                                                                                                select 'clinic', exists (select 1 from live where kind = 'doctor')
                                                                                                                                                                                                                                                                                                                                                                                                                  union all
                                                                                                                                                                                                                                                                                                                                                                                                                    select 'nursing', exists (
                                                                                                                                                                                                                                                                                                                                                                                                                        select 1 from public.service_items si
                                                                                                                                                                                                                                                                                                                                                                                                                            join public.provider_service_coverage c on c.service_item_id = si.id and c.active
                                                                                                                                                                                                                                                                                                                                                                                                                                join live l on l.id = c.provider_id
                                                                                                                                                                                                                                                                                                                                                                                                                                    where si.sector = 'nursing' and si.active
                                                                                                                                                                                                                                                                                                                                                                                                                                          and coalesce((to_jsonb(si) ->> 'nursing_intake_open')::boolean, false)
                                                                                                                                                                                                                                                                                                                                                                                                                                                and coalesce((l.j ->> 'nursing_credential_verified')::boolean, false))
                                                                                                                                                                                                                                                                                                                                                                                                                                                  union all
                                                                                                                                                                                                                                                                                                                                                                                                                                                    select 'maintenance', exists (select 1 from covered where sector = 'maintenance')
                                                                                                                                                                                                                                                                                                                                                                                                                                                      union all
                                                                                                                                                                                                                                                                                                                                                                                                                                                        select 'car', exists (select 1 from covered where sector = 'car')
                                                                                                                                                                                                                                                                                                                                                                                                                                                          union all
                                                                                                                                                                                                                                                                                                                                                                                                                                                            select 'education', (
                                                                                                                                                                                                                                                                                                                                                                                                                                                                exists (select 1 from live where kind = 'teacher')
                                                                                                                                                                                                                                                                                                                                                                                                                                                                    or exists (select 1 from public.courses c join live l on l.id = c.teacher_id where c.active)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                        or exists (select 1 from public.tutor_sessions s join live l on l.id = s.teacher_id where s.status = 'open'));
                                                                                                                                                                                                                                                                                                                                                                                                                                                                        $function$;

drop function if exists public.my_order_tracking(uuid);
grant execute on function public.sector_availability() to anon, authenticated;
-- A2) the customer sees the courier's name and phone while the order is on the way
CREATE OR REPLACE FUNCTION public.my_order_tracking(p_order uuid)
 RETURNS TABLE(status text, sector text, ref text, scheduled_at timestamp with time zone, queue_position integer, ahead_count integer, events jsonb, courier_name text, courier_phone text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); o public.orders%rowtype; v_ahead int := 0;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select * into o from public.orders where id = p_order and customer_id = v_uid;
  if not found then raise exception 'الطلب ده مش بتاعك' using errcode = '42501'; end if;

  if o.sector = 'clinic' and o.scheduled_at is not null and o.provider_id is not null
     and o.status not in ('done','cancelled','noshow') then
    select count(*) into v_ahead from public.orders x
     where x.provider_id = o.provider_id
       and x.sector = 'clinic'
       and x.scheduled_at::date = o.scheduled_at::date
       and x.scheduled_at < o.scheduled_at
       and x.status not in ('done','cancelled','noshow');
  end if;

  return query
  select o.status, o.sector, o.ref, o.scheduled_at,
         (v_ahead + 1)::int, v_ahead::int,
         coalesce((select jsonb_agg(jsonb_build_object('status', e.to_status, 'note', e.note, 'at', e.created_at) order by e.created_at)
                     from public.order_events e where e.order_id = o.id), '[]'::jsonb),
         case when o.status in ('delivered','done','cancelled') then null else c.courier_name end,
         case when o.status in ('delivered','done','cancelled') then null else c.courier_phone end
    from (select 1) as one
    left join lateral (
      select pr.display_name as courier_name, pc.phone as courier_phone
        from public.delivery_requests dr
        join public.providers pr on pr.id = dr.courier_id
        left join public.provider_contacts pc on pc.provider_id = pr.id
       where dr.order_id = o.id
         and dr.courier_id is not null
         and dr.status in ('assigned','picked_up')
       order by dr.created_at desc
       limit 1
    ) c on true;
end $function$;

grant execute on function public.my_order_tracking(uuid) to anon, authenticated;
-- A3) the customer gets a message on every custom-request status change, not only some
CREATE OR REPLACE FUNCTION public.notify_custom_request_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_text text;
begin
  if coalesce(new.external_user_id, '') = '' or new.channel = 'web' then return new; end if;
  if new.status = 'quoted' and old.status is distinct from 'quoted' then
    v_text := 'عرض السعر لطلبك ' || new.ref || E'\nالسعر: ' || coalesce(new.price_egp, 0)::text ||
      ' ج.م + توصيل ' || coalesce(new.delivery_fee_egp, 0)::text || ' ج.م' ||
      case when coalesce(new.quote_note, '') <> '' then E'\nملاحظة: ' || new.quote_note else '' end ||
      E'\n\nرد بـ 1 لو موافق، أو 2 لو مش عايز.';
    perform public.channel_send(new.channel, new.external_user_id, v_text);
  elsif new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    v_text := 'تم تأكيد طلبك ' || new.ref || ' ✅' ||
      E'\nهنبدأ التنفيذ والتوصيل، وهنكلمك على ' || coalesce(new.contact_phone, 'رقمك') || ' لو احتجنا.';
    perform public.channel_send(new.channel, new.external_user_id, v_text);
  elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    perform public.channel_send(new.channel, new.external_user_id, 'اتلغى طلبك ' || new.ref || '.');
  end if;
  return new;
end $function$;

-- A4) stamp delivered_at when a delivery is delivered
CREATE OR REPLACE FUNCTION public.courier_set_delivery_status(p_request uuid, p_to text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_me uuid; v_row public.delivery_requests%rowtype;
begin
  if p_to not in ('picked_up','delivered') then raise exception 'الحالة غير مسموحة' using errcode='22023'; end if;
  select id into v_me from public.providers where user_id=(select auth.uid()) and kind='courier' and approved and active;
  if v_me is null then raise exception 'مندوب غير معتمد' using errcode='42501'; end if;
  select * into v_row from public.delivery_requests where id=p_request for update;
  if not found then raise exception 'الطلب غير موجود' using errcode='P0002'; end if;
  if v_row.courier_id is distinct from v_me then raise exception 'الطلب غير مسند إليك' using errcode='42501'; end if;
  if not ((v_row.status='assigned' and p_to='picked_up') or (v_row.status='picked_up' and p_to='delivered')) then
    raise exception 'انتقال الحالة غير مسموح' using errcode='22023'; end if;
  update public.delivery_requests
     set status = p_to,
         updated_at = now(),
         delivered_at = case when p_to = 'delivered' then coalesce(delivered_at, now()) else delivered_at end
   where id = p_request;
end $function$;

-- A5) refuse a product order from a merchant that is not sellable (hidden / unapproved / test)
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
  if not public.merchant_is_sellable(v_p.merchant_id) then
    raise exception 'المتجر اللي بيبيع الصنف ده مش بيستقبل طلبات دلوقتي. جرّب صنف تاني، ولو محتاجه بجد كلّمنا من خدمة العملاء.'
      using errcode = '22023';
  end if;

  v_total := coalesce(v_p.discount_price_egp, v_p.price_egp) * p_qty;
  update public.products set stock = stock - p_qty where id = p_product;

  insert into public.orders (customer_id, provider_id, sector, item_id, product_id, quantity, address, notes, price_egp, deposit_egp, source)
  values (v_uid, v_p.merchant_id, 'store', null, p_product, p_qty, trim(p_address), nullif(trim(coalesce(p_notes,'')),''), v_total, 0, v_src)
  returning id, ref into v_id, v_ref;

  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (v_id, v_uid, null, 'new', 'تم استلام طلب المنتج');
  return query select v_id, v_ref, v_total;
end $function$;

-- A6) a doctor cannot close a visit before the visit outcome is recorded
CREATE OR REPLACE FUNCTION public.doctor_set_appointment_status(p_order uuid, p_to text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_pid uuid := public.current_provider_id(); v_order public.orders%rowtype; v_ok boolean;
begin
  if auth.uid() is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if v_pid is null then raise exception 'الحساب ده مش مقدم خدمة معتمد' using errcode = '42501'; end if;
  select * into v_order from public.orders where id = p_order for update;
  if not found or v_order.provider_id is distinct from v_pid then raise exception 'الحجز ده مش تبعك' using errcode = '42501'; end if;
  v_ok := (v_order.status, p_to) in (('new','confirmed'),('new','cancelled'),('confirmed','in_progress'),('confirmed','cancelled'),('in_progress','done'));
  if not v_ok then raise exception 'التغيير ده مش مسموح' using errcode = '42501'; end if;
  if p_to = 'done' and v_order.sector = 'clinic' and not exists (select 1 from public.visit_outcomes where order_id = p_order) then
    raise exception 'سجل الإجراءات المنفذة (أو لا شيء) قبل إنهاء الزيارة' using errcode = '22023';
  end if;
  update public.orders set status = p_to, updated_at = now() where id = p_order;
  insert into public.order_events (order_id, actor_id, from_status, to_status, note) values (p_order, auth.uid(), v_order.status, p_to, coalesce(p_note, 'من الطبيب'));
end $function$;

-- B1) merge: nearest provider (TEST) AND only providers that can actually receive the order (PROD)
CREATE OR REPLACE FUNCTION public.service_order_pick_provider(p_order uuid, p_exclude uuid[] DEFAULT '{}'::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_item int; v_sector text; v_pid uuid; v_pt text; v_lat double precision; v_lng double precision;
begin
  select o.item_id, o.sector into v_item, v_sector from public.orders o where o.id = p_order;
  if v_item is null or v_sector is null or v_sector not in ('maintenance','car') then return null; end if;
  -- Where the customer is: the point passed by this very order (same transaction), else the saved order location.
  v_pt := nullif(pg_catalog.current_setting('wasla.order_point', true), '');
  if v_pt is not null then
    v_lat := nullif(pg_catalog.split_part(v_pt, ',', 1), '')::double precision;
    v_lng := nullif(pg_catalog.split_part(v_pt, ',', 2), '')::double precision;
  else
    select l.lat, l.lng into v_lat, v_lng from public.order_locations l where l.order_id = p_order;
  end if;
  select p.id into v_pid
  from public.providers p
  join public.provider_service_coverage c
    on c.provider_id = p.id and c.service_item_id = v_item and c.active
  left join public.provider_base_locations b on b.provider_id = p.id and b.lat is not null and b.lng is not null
  where p.approved and p.active and not p.is_test
    and p.kind in ('technician','merchant')
    -- A request nobody can hear is a lost sale and a manual relay: keep PROD's channel guard.
    and public.merchant_has_channel(p.user_id)
    and not (p.id = any(coalesce(p_exclude, '{}'::uuid[])))
  order by
    -- nearest first, in 3 km bands so providers inside the same town still share the load; unknown places go last
    case when v_lat is not null and v_lng is not null and b.lat is not null then
      pg_catalog.floor((6371000 * 2 * pg_catalog.asin(pg_catalog.sqrt(least(1,
        pg_catalog.power(pg_catalog.sin(pg_catalog.radians(b.lat - v_lat) / 2), 2)
        + pg_catalog.cos(pg_catalog.radians(v_lat)) * pg_catalog.cos(pg_catalog.radians(b.lat))
        * pg_catalog.power(pg_catalog.sin(pg_catalog.radians(b.lng - v_lng) / 2), 2))))) / 3000.0)
    end nulls last,
    p.last_order_assigned_at nulls first, p.id
  limit 1;
  return v_pid;
end $function$;

-- B2) merge: PROD's implementation (empty search_path, phone trim, profiles fallback) with admin-only access
CREATE OR REPLACE FUNCTION public.admin_reset_user_password(p_phone text, p_new_password text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_caller_role text;
  v_user_id uuid;
  v_local text;
begin
  select role into v_caller_role from public.profiles where id = auth.uid();
  -- PROD implementation kept, but founder-only: there is no staff role in use yet.
  if v_caller_role is distinct from 'admin' then
    raise exception 'الصفحة دي للمؤسس بس' using errcode = '42501';
  end if;

  if p_phone is null or p_phone !~ '^01[0-25][0-9]{8}$' then
    raise exception 'رقم الموبايل غير صحيح' using errcode = '22023';
  end if;

  if p_new_password is null or length(p_new_password) < 8 then
    raise exception 'الرقم السري الجديد لازم 8 أحرف على الأقل' using errcode = '22023';
  end if;

  v_local := btrim(p_phone);
  select id into v_user_id from auth.users where email = v_local || '@wasla.app';
  if v_user_id is null then
    select p.id into v_user_id from public.profiles p where p.phone = v_local limit 1;
  end if;
  if v_user_id is null then
    raise exception 'الرقم ده مش متسجل عندنا' using errcode = '22023';
  end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = v_user_id;

  return 'تم تغيير الرقم السري للمستخدم';
end $function$;

commit;
