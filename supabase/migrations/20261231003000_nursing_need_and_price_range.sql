-- «محتاج إيه» + نطاق السعر: the customer says what he actually needs (writing or a voice note) before
-- the provider prices the visit, and the visit carries «من / إلى» instead of one number.
alter table public.service_items add column if not exists price_min_egp integer;
alter table public.service_items add column if not exists price_max_egp integer;
alter table public.service_items add column if not exists description text;

do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'service_items_price_range_check') then
    alter table public.service_items add constraint service_items_price_range_check
      check (price_min_egp is null or price_max_egp is null or (price_min_egp >= 0 and price_max_egp >= price_min_egp));
  end if;
end $do$;

alter table public.orders add column if not exists need_text text;
alter table public.orders add column if not exists need_audio_path text;
alter table public.orders add column if not exists need_voice_only boolean not null default false;

create or replace view public.public_nursing_items as
 select id, name, price_egp, price_min_egp, price_max_egp, description
 from public.service_items
 where sector = 'nursing'::text and active and nursing_intake_open;

create or replace function public.request_nursing_visit_v2(
  p_item integer, p_address text, p_notes text default null, p_idempotency_key text default null,
  p_need_text text default null, p_need_audio_path text default null, p_need_voice_only boolean default false)
returns table(out_order_id uuid, out_ref text, out_price integer, out_quoted boolean)
language plpgsql security definer set search_path to 'public' as $function$
declare v_uid uuid := auth.uid(); v_item public.service_items%rowtype; v_order public.orders%rowtype; v_recent int;
        v_need text := nullif(btrim(coalesce(p_need_text, '')), '');
        v_audio text := nullif(btrim(coalesce(p_need_audio_path, '')), '');
        v_price integer;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if p_address is null or char_length(trim(p_address)) < 4 or char_length(trim(p_address)) > 255 then raise exception 'العنوان غير صالح' using errcode = '22023'; end if;
  if p_notes is not null and char_length(p_notes) > 500 then raise exception 'الملاحظات أطول من المسموح' using errcode = '22023'; end if;
  if v_need is not null and char_length(v_need) > 500 then raise exception 'وصف الاحتياج أطول من المسموح' using errcode = '22023'; end if;
  -- A recording always belongs to the customer who made it: the path starts with his own id.
  if v_audio is not null and (char_length(v_audio) > 200 or v_audio not like v_uid::text || '/%') then raise exception 'الملف الصوتي غير صالح' using errcode = '22023'; end if;
  if p_idempotency_key is not null and (char_length(trim(p_idempotency_key)) < 8 or char_length(trim(p_idempotency_key)) > 128) then raise exception 'مفتاح منع التكرار غير صالح' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_uid::text, 0));
  if p_idempotency_key is not null then
    select * into v_order from public.orders where customer_id = v_uid and idempotency_key = trim(p_idempotency_key);
    if found then return query select v_order.id, v_order.ref, v_order.price_egp, v_order.price_egp is null; return; end if;
  end if;
  if not (exists (select 1 from public.consents where user_id = v_uid and kind = 'terms')
      and exists (select 1 from public.consents where user_id = v_uid and kind = 'privacy')
      and exists (select 1 from public.consents where user_id = v_uid and kind = 'health_data')) then
    raise exception 'لازم توافق على الشروط والخصوصية والبيانات الصحية الأول' using errcode = '42501'; end if;
  select count(*) into v_recent from public.orders where customer_id = v_uid and created_at > now() - interval '10 minutes';
  if v_recent >= 5 then raise exception 'طلبات كتير في وقت قصير، استنى شوية' using errcode = '53400'; end if;
  select * into v_item from public.service_items where id = p_item and sector = 'nursing' and active = true and nursing_intake_open = true for share;
  if not found or not exists (select 1 from public.provider_service_coverage c join public.providers pr on pr.id = c.provider_id where c.service_item_id = p_item and c.active and pr.approved and pr.active and not pr.is_test and pr.nursing_credential_verified) then raise exception 'الخدمة دي مش متاحة للطلب حاليًا' using errcode = '22023'; end if;
  -- A visit with a range, or one priced after the visit, starts with no price: the provider quotes it.
  v_price := case when v_item.price_min_egp is not null or v_item.price_max_egp is not null or coalesce(v_item.price_after_quote, false)
                  then null else v_item.price_egp end;
  insert into public.orders (customer_id, sector, item_id, address, notes, price_egp, deposit_egp, source, idempotency_key, need_text, need_audio_path, need_voice_only)
  values (v_uid, 'nursing', p_item, trim(p_address), nullif(trim(coalesce(p_notes, '')), ''), v_price, 0, 'web',
          nullif(trim(coalesce(p_idempotency_key, '')), ''), v_need, v_audio, coalesce(p_need_voice_only, false))
  returning * into v_order;
  insert into public.order_events (order_id, actor_id, from_status, to_status, note) values (v_order.id, v_uid, null, 'new', 'تم استلام طلب التمريض');
  return query select v_order.id, v_order.ref, v_order.price_egp, v_order.price_egp is null;
end $function$;
revoke all on function public.request_nursing_visit_v2(integer,text,text,text,text,text,boolean) from public, anon;
grant execute on function public.request_nursing_visit_v2(integer,text,text,text,text,text,boolean) to authenticated;

-- The provider (or staff) names the final price; inside the range the visit carries, never outside it.
create or replace function public.quote_order_v4(p_order uuid, p_price integer)
returns integer language plpgsql security definer set search_path to '' as $function$
declare v public.orders%rowtype; v_new int; v_item public.service_items%rowtype; v_provider uuid;
begin
  select * into v from public.orders where id = p_order for update;
  if not found then raise exception 'الطلب غير موجود' using errcode = 'P0002'; end if;
  v_provider := (select public.current_provider_id());
  if not (coalesce(public.is_staff(), false) or (v_provider is not null and v_provider = v.provider_id)) then
    raise exception 'غير مصرح بإرسال عرض السعر' using errcode = '42501';
  end if;
  if p_price is null or p_price < 0 or p_price > 10000000 then raise exception 'السعر غير صالح' using errcode = '22023'; end if;
  select * into v_item from public.service_items where id = v.item_id;
  if v_item.price_min_egp is not null and p_price < v_item.price_min_egp then
    raise exception 'السعر أقل من النطاق المعلن للخدمة (من % ج.م)', v_item.price_min_egp using errcode = '22023'; end if;
  if v_item.price_max_egp is not null and p_price > v_item.price_max_egp then
    raise exception 'السعر أعلى من النطاق المعلن للخدمة (إلى % ج.م)', v_item.price_max_egp using errcode = '22023'; end if;
  if v.status not in ('new','quoted') then raise exception 'لا يمكن تعديل السعر بعد تأكيد الطلب' using errcode = '42501'; end if;
  v_new := v.quote_version + 1;
  update public.orders set quote_price_egp = p_price, quote_version = v_new, status = 'quoted', updated_at = now() where id = p_order;
  insert into public.order_events(order_id, actor_id, from_status, to_status, note)
  values (p_order, (select auth.uid()), v.status, 'quoted', 'عرض سعر رقم ' || v_new || ': ' || p_price);
  return v_new;
end $function$;
revoke all on function public.quote_order_v4(uuid,integer) from public, anon;
grant execute on function public.quote_order_v4(uuid,integer) to authenticated;

-- The voice note itself: a private bucket, the customer's own folder, and staff reading for the visit.
insert into storage.buckets (id, name, public) values ('order-needs','order-needs',false)
on conflict (id) do nothing;

drop policy if exists order_needs_customer_write on storage.objects;
create policy order_needs_customer_write on storage.objects for insert to authenticated
  with check (bucket_id = 'order-needs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists order_needs_customer_read on storage.objects;
create policy order_needs_customer_read on storage.objects for select to authenticated
  using (bucket_id = 'order-needs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists order_needs_staff_read on storage.objects;
create policy order_needs_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'order-needs' and coalesce(public.is_staff(), false));
