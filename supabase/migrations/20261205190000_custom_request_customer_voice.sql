-- A web customer must hear about every change to their «اطلب أي حاجة» request inside the site:
-- a bell notification on each status change, and the two answers they could only give by phone before.

-- 1. the notification kind, added to whatever the check already allows so nothing in use breaks
do $do$
declare v_def text; v_kinds text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check';
  if v_def is not null then
    v_kinds := array(select distinct m[1] from regexp_matches(v_def, '''([a-z_]+)''', 'g') m);
  else
    v_kinds := array[]::text[];
  end if;
  v_kinds := v_kinds || array(select distinct kind from public.notifications);
  v_kinds := v_kinds || array['custom_status'];
  v_kinds := array(select distinct unnest(v_kinds) order by 1);
  if v_def is not null then
    execute 'alter table public.notifications drop constraint notifications_kind_check';
  end if;
  execute format('alter table public.notifications add constraint notifications_kind_check check (kind in (%s))',
                 (select string_agg(quote_literal(k), ',') from unnest(v_kinds) k));
end $do$;

-- 2. every status change lands in the customer's own notifications, whatever channel they came from
create or replace function public.custom_request_notify_customer()
returns trigger language plpgsql security definer set search_path to ''
as $f$
declare v_line text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  v_line := new.ref || ' · ' || case new.status
    when 'new' then 'وصلنا طلبك، بنسعّره وبنرجعلك بالسعر قبل ما ننفذ.'
    when 'quoted' then 'السعر ' || coalesce(new.price_egp, 0)::text || ' ج.م + توصيل '
      || coalesce(new.delivery_fee_egp, 0)::text || ' ج.م. افتح طلبك ووافق أو ارفض.'
    when 'accepted' then 'سجلنا موافقتك على السعر، وهنأكد الطلب ونبدأ.'
    when 'confirmed' then 'الطلب اتأكد وهنبدأ التنفيذ.'
    when 'bought' then 'اشتريناه وبنجهزه للتوصيل.'
    when 'out_for_delivery' then 'خرج مع المندوب وهيوصلك.'
    when 'delivered' then 'وصل لباب البيت. شكرًا لثقتك.'
    when 'closed' then 'الطلب اتقفل.'
    when 'cancelled' then 'الطلب اتلغى. لو ده مش صح كلمنا.'
    when 'refused' then 'الطلب اترفض. كلمنا لو محتاج توضيح.'
    else new.status end;
  insert into public.notifications (user_id, kind, ref_id, info)
  values (new.customer_id, 'custom_status', new.id, left(v_line, 200));
  return new;
end $f$;

drop trigger if exists custom_requests_notify_customer on public.custom_requests;
create trigger custom_requests_notify_customer
  after insert or update on public.custom_requests
  for each row execute function public.custom_request_notify_customer();

-- 3. the customer's own answer to a quote, on the site
create or replace function public.custom_request_accept(p_id uuid)
returns public.custom_requests language plpgsql security definer set search_path to ''
as $f$
declare r public.custom_requests;
begin
  select * into r from public.custom_requests where id = p_id;
  if not found then raise exception 'الطلب مش موجود.' using errcode = 'P0002'; end if;
  if r.customer_id <> auth.uid() then raise exception 'الطلب ده مش بتاعك.' using errcode = '42501'; end if;
  if r.status <> 'quoted' then raise exception 'الطلب مش في مرحلة السعر دلوقتي.' using errcode = '22000'; end if;
  update public.custom_requests
     set status = 'accepted', updated_at = pg_catalog.now()
   where id = p_id and status = 'quoted'
   returning * into r;
  if not found then raise exception 'الطلب اتغير قبل موافقتك، افتحه من تاني.' using errcode = '40001'; end if;
  return r;
end $f$;

create or replace function public.custom_request_decline(p_id uuid)
returns public.custom_requests language plpgsql security definer set search_path to ''
as $f$
declare r public.custom_requests;
begin
  select * into r from public.custom_requests where id = p_id;
  if not found then raise exception 'الطلب مش موجود.' using errcode = 'P0002'; end if;
  if r.customer_id <> auth.uid() then raise exception 'الطلب ده مش بتاعك.' using errcode = '42501'; end if;
  if r.status <> 'quoted' then raise exception 'الطلب مش في مرحلة السعر دلوقتي.' using errcode = '22000'; end if;
  update public.custom_requests
     set status = 'cancelled', cancelled_at = pg_catalog.now(), cancel_reason = 'العميل رفض السعر', updated_at = pg_catalog.now()
   where id = p_id and status = 'quoted'
   returning * into r;
  if not found then raise exception 'الطلب اتغير قبل ردك، افتحه من تاني.' using errcode = '40001'; end if;
  return r;
end $f$;

revoke all on function public.custom_request_accept(uuid) from public;
revoke all on function public.custom_request_decline(uuid) from public;
grant execute on function public.custom_request_accept(uuid) to authenticated;
grant execute on function public.custom_request_decline(uuid) to authenticated;
