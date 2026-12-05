-- «اطلب أي حاجة في شبين»: a customer asks for anything, including from a shop that is not on Wasla,
-- by text, photo or voice note. The request gets its own number and is tracked by the customer while
-- the operations team prices it. It does not touch public.orders: every orders row books 1% commission
-- through commission_rate_bp(), and the rate for this sector has not been approved by the owner yet.

create table if not exists public.custom_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('WQ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))),
  customer_id uuid not null references auth.users(id) on delete cascade,
  body text not null,
  photo_paths text[] not null default '{}',
  voice_path text,
  voice_seconds int,
  voice_transcript text,
  area text,
  address text,
  lat double precision,
  lng double precision,
  status text not null default 'new',
  price_egp int,
  delivery_fee_egp int,
  quote_note text,
  quoted_by uuid,
  quoted_at timestamptz,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint custom_requests_status check (status in ('new','quoted','confirmed','cancelled')),
  constraint custom_requests_body_len check (char_length(body) between 4 and 800),
  constraint custom_requests_price check (price_egp is null or price_egp >= 0),
  constraint custom_requests_fee check (delivery_fee_egp is null or delivery_fee_egp >= 0)
);
create index if not exists custom_requests_customer_idx on public.custom_requests (customer_id, created_at desc);
create index if not exists custom_requests_status_idx on public.custom_requests (status, created_at desc);

alter table public.custom_requests enable row level security;

drop policy if exists custom_requests_owner_read on public.custom_requests;
create policy custom_requests_owner_read on public.custom_requests
  for select to authenticated using (customer_id = auth.uid());

drop policy if exists custom_requests_staff_read on public.custom_requests;
create policy custom_requests_staff_read on public.custom_requests
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));

-- Photos and voice notes. Private bucket: the customer writes under his own id, the team reads all.
insert into storage.buckets (id, name, public) values ('custom-requests','custom-requests', false)
on conflict (id) do nothing;

drop policy if exists custom_requests_files_insert on storage.objects;
create policy custom_requests_files_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'custom-requests' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists custom_requests_files_read on storage.objects;
create policy custom_requests_files_read on storage.objects
  for select to authenticated
  using (bucket_id = 'custom-requests' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff'))
  ));

create or replace function public.custom_request_create(
  p_body text,
  p_photo_paths text[] default '{}',
  p_voice_path text default null,
  p_voice_seconds int default null,
  p_area text default null,
  p_address text default null,
  p_lat double precision default null,
  p_lng double precision default null
) returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare
  v_uid uuid := (select auth.uid());
  v_row public.custom_requests;
  v_recent int;
begin
  if v_uid is null then raise exception 'سجل الدخول الأول' using errcode = '28000'; end if;
  if p_body is null or char_length(btrim(p_body)) < 4 then
    raise exception 'اكتب اللي محتاجه' using errcode = '22023';
  end if;
  if char_length(btrim(p_body)) > 800 then
    raise exception 'الوصف طويل أوي، اختصره شوية' using errcode = '22023';
  end if;

  select count(*) into v_recent from public.custom_requests
   where customer_id = v_uid and created_at > now() - interval '10 minutes';
  if v_recent >= 3 then
    raise exception 'طلبات كتير في وقت قصير، استنى شوية' using errcode = '53400';
  end if;

  insert into public.custom_requests (customer_id, body, photo_paths, voice_path, voice_seconds, area, address, lat, lng)
  values (v_uid, btrim(p_body), coalesce(p_photo_paths, '{}'), p_voice_path, p_voice_seconds,
          nullif(btrim(coalesce(p_area,'')), ''), nullif(btrim(coalesce(p_address,'')), ''), p_lat, p_lng)
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'ref', v_row.ref, 'status', v_row.status);
end $function$;

create or replace function public.custom_request_mine()
returns table (id uuid, ref text, body text, status text, price_egp int, delivery_fee_egp int, quote_note text,
               photo_paths text[], voice_path text, voice_transcript text, created_at timestamptz, updated_at timestamptz)
language sql stable security definer set search_path to '' as $function$
  select r.id, r.ref, r.body, r.status, r.price_egp, r.delivery_fee_egp, r.quote_note,
         r.photo_paths, r.voice_path, r.voice_transcript, r.created_at, r.updated_at
    from public.custom_requests r
   where r.customer_id = (select auth.uid())
   order by r.created_at desc
   limit 30
$function$;

create or replace function public.custom_request_queue()
returns table (id uuid, ref text, body text, status text, area text, address text, phone text, customer text,
               photo_paths text[], voice_path text, voice_seconds int, voice_transcript text,
               price_egp int, delivery_fee_egp int, quote_note text, created_at timestamptz)
language sql stable security definer set search_path to '' as $function$
  select r.id, r.ref, r.body, r.status, r.area, r.address, p.phone, p.full_name,
         r.photo_paths, r.voice_path, r.voice_seconds, r.voice_transcript,
         r.price_egp, r.delivery_fee_egp, r.quote_note, r.created_at
    from public.custom_requests r
    left join public.profiles p on p.id = r.customer_id
   where exists (select 1 from public.profiles s where s.id = (select auth.uid()) and s.role in ('admin','staff'))
     and r.status <> 'cancelled'
   order by case r.status when 'new' then 0 when 'quoted' then 1 else 2 end, r.created_at
   limit 100
$function$;

create or replace function public.custom_request_quote(p_id uuid, p_price_egp int, p_delivery_fee_egp int, p_note text default null)
returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare v_row public.custom_requests;
begin
  if not exists (select 1 from public.profiles s where s.id = (select auth.uid()) and s.role in ('admin','staff')) then
    raise exception 'الصفحة دي لفريق التشغيل بس' using errcode = '42501';
  end if;
  if p_price_egp is null or p_price_egp < 0 then raise exception 'السعر غير صحيح' using errcode = '22023'; end if;
  if p_delivery_fee_egp is null or p_delivery_fee_egp < 0 then raise exception 'رسوم التوصيل غير صحيحة' using errcode = '22023'; end if;

  update public.custom_requests
     set price_egp = p_price_egp,
         delivery_fee_egp = p_delivery_fee_egp,
         quote_note = nullif(btrim(coalesce(p_note,'')), ''),
         status = case when status = 'new' then 'quoted' else status end,
         quoted_by = (select auth.uid()), quoted_at = now(), updated_at = now()
   where id = p_id and status in ('new','quoted')
   returning * into v_row;
  if not found then raise exception 'الطلب مش موجود أو اتقفل' using errcode = '22023'; end if;
  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'price', v_row.price_egp, 'fee', v_row.delivery_fee_egp);
end $function$;

create or replace function public.custom_request_confirm(p_id uuid)
returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare v_row public.custom_requests;
begin
  if not exists (select 1 from public.profiles s where s.id = (select auth.uid()) and s.role in ('admin','staff')) then
    raise exception 'الصفحة دي لفريق التشغيل بس' using errcode = '42501';
  end if;
  update public.custom_requests
     set status = 'confirmed', confirmed_at = now(), updated_at = now()
   where id = p_id and status = 'quoted' and price_egp is not null
   returning * into v_row;
  if not found then raise exception 'لازم تسعر الطلب الأول قبل التأكيد' using errcode = '22023'; end if;
  return jsonb_build_object('id', v_row.id, 'ref', v_row.ref, 'status', v_row.status);
end $function$;

create or replace function public.custom_request_cancel(p_id uuid)
returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare v_row public.custom_requests; v_uid uuid := (select auth.uid());
begin
  update public.custom_requests
     set status = 'cancelled', cancelled_at = now(), updated_at = now()
   where id = p_id
     and status in ('new','quoted')
     and (customer_id = v_uid
          or exists (select 1 from public.profiles s where s.id = v_uid and s.role in ('admin','staff')))
   returning * into v_row;
  if not found then raise exception 'مش متاح إلغاء الطلب ده' using errcode = '22023'; end if;
  return jsonb_build_object('id', v_row.id, 'status', v_row.status);
end $function$;

create or replace function public.custom_request_transcript(p_id uuid, p_text text)
returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare v_row public.custom_requests;
begin
  if not exists (select 1 from public.profiles s where s.id = (select auth.uid()) and s.role in ('admin','staff')) then
    raise exception 'الصفحة دي لفريق التشغيل بس' using errcode = '42501';
  end if;
  update public.custom_requests
     set voice_transcript = nullif(btrim(coalesce(p_text,'')), ''), updated_at = now()
   where id = p_id
   returning * into v_row;
  if not found then raise exception 'الطلب مش موجود' using errcode = '22023'; end if;
  return jsonb_build_object('id', v_row.id, 'transcript', v_row.voice_transcript);
end $function$;

grant execute on function public.custom_request_create(text, text[], text, int, text, text, double precision, double precision) to authenticated;
grant execute on function public.custom_request_mine() to authenticated;
grant execute on function public.custom_request_queue() to authenticated;
grant execute on function public.custom_request_quote(uuid, int, int, text) to authenticated;
grant execute on function public.custom_request_confirm(uuid) to authenticated;
grant execute on function public.custom_request_cancel(uuid) to authenticated;
grant execute on function public.custom_request_transcript(uuid, text) to authenticated;
