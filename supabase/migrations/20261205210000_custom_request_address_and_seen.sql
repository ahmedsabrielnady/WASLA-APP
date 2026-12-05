-- Item 4 and 6 of the customer review:
--   the address becomes required at the moment the customer accepts a price (not when asking),
--   the customer can cancel before the team starts buying, and
--   the customer is told when a human has actually looked at the request.

alter table public.custom_requests add column if not exists seen_at timestamptz;

-- the tracker needs the address and the seen mark
drop function if exists public.custom_request_mine();
create function public.custom_request_mine()
returns table(id uuid, ref text, body text, status text, price_egp integer, delivery_fee_egp integer,
              quote_note text, photo_paths text[], voice_path text, voice_transcript text,
              address text, seen_at timestamptz, created_at timestamptz, updated_at timestamptz)
language sql stable security definer set search_path to ''
as $f$
  select r.id, r.ref, r.body, r.status, r.price_egp, r.delivery_fee_egp, r.quote_note,
         r.photo_paths, r.voice_path, r.voice_transcript, r.address, r.seen_at, r.created_at, r.updated_at
    from public.custom_requests r
   where r.customer_id = (select auth.uid())
   order by r.created_at desc
   limit 30
$f$;

-- accepting a price needs somewhere to deliver to
drop function if exists public.custom_request_accept(uuid);
create function public.custom_request_accept(p_id uuid, p_address text default null)
returns public.custom_requests language plpgsql security definer set search_path to ''
as $f$
declare r public.custom_requests; v_addr text;
begin
  select * into r from public.custom_requests where id = p_id;
  if not found then raise exception 'الطلب مش موجود.' using errcode = 'P0002'; end if;
  if r.customer_id <> auth.uid() then raise exception 'الطلب ده مش بتاعك.' using errcode = '42501'; end if;
  if r.status <> 'quoted' then raise exception 'الطلب مش في مرحلة السعر دلوقتي.' using errcode = '22000'; end if;
  v_addr := nullif(btrim(coalesce(p_address, '')), '');
  if v_addr is null then v_addr := nullif(btrim(coalesce(r.address, '')), ''); end if;
  if v_addr is null then
    raise exception 'اكتب العنوان أو أقرب علامة الأول، عشان نقدر نوصّلك.' using errcode = '23514';
  end if;
  update public.custom_requests
     set status = 'accepted', address = v_addr, updated_at = pg_catalog.now()
   where id = p_id and status = 'quoted'
   returning * into r;
  if not found then raise exception 'الطلب اتغير قبل موافقتك، افتحه من تاني.' using errcode = '40001'; end if;
  return r;
end $f$;

-- the customer can stop a request until the team has bought it
create or replace function public.custom_request_customer_cancel(p_id uuid)
returns public.custom_requests language plpgsql security definer set search_path to ''
as $f$
declare r public.custom_requests;
begin
  select * into r from public.custom_requests where id = p_id;
  if not found then raise exception 'الطلب مش موجود.' using errcode = 'P0002'; end if;
  if r.customer_id <> auth.uid() then raise exception 'الطلب ده مش بتاعك.' using errcode = '42501'; end if;
  if r.status not in ('new', 'quoted', 'accepted', 'confirmed') then
    raise exception 'الطلب بدأ التنفيذ، كلمنا عشان نلغيه.' using errcode = '22000';
  end if;
  update public.custom_requests
     set status = 'cancelled', cancelled_at = pg_catalog.now(),
         cancel_reason = 'العميل لغى الطلب', updated_at = pg_catalog.now()
   where id = p_id and status in ('new', 'quoted', 'accepted', 'confirmed')
   returning * into r;
  if not found then raise exception 'الطلب اتغير قبل كده، افتحه من تاني.' using errcode = '40001'; end if;
  return r;
end $f$;

-- "a human has looked at this": the team's queue marks what it shows
create or replace function public.custom_request_mark_seen()
returns integer language plpgsql security definer set search_path to ''
as $f$
declare n integer;
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  update public.custom_requests set seen_at = pg_catalog.now()
   where seen_at is null and status = 'new';
  get diagnostics n = row_count;
  return n;
end $f$;

revoke all on function public.custom_request_accept(uuid, text) from public;
revoke all on function public.custom_request_customer_cancel(uuid) from public;
revoke all on function public.custom_request_mark_seen() from public;
grant execute on function public.custom_request_accept(uuid, text) to authenticated;
grant execute on function public.custom_request_customer_cancel(uuid) to authenticated;
grant execute on function public.custom_request_mark_seen() to authenticated;
grant execute on function public.custom_request_mine() to authenticated;
