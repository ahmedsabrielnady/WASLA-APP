-- Pre-visit intake for clinic bookings: a complaint plus up to 3 compressed images.
-- TEST only. Production needs legal/privacy review first. Private bucket, explicit consent,
-- readable only by the customer and the booked doctor, deleted 30 days after the visit is done or cancelled.
create table if not exists public.visit_intake (
  order_id uuid primary key references public.orders(id) on delete cascade,
  complaint text not null check (char_length(complaint) between 3 and 1000),
  image_paths text[] not null default '{}' check (cardinality(image_paths) <= 3),
  consent_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.visit_intake enable row level security;
revoke all on public.visit_intake from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visit-intake','visit-intake', false, 1048576, array['image/jpeg','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg','image/webp'];

-- path = <order_id>/<n>.jpg
create or replace function public.intake_path_upload_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.orders o where o.id::text = split_part(p_name,'/',1)
   and o.customer_id = (select auth.uid()) and o.sector = 'clinic' and o.status in ('new','confirmed')
   and p_name ~ '^[0-9a-f-]{36}/[1-3]\.(jpg|webp)$') $$;
create or replace function public.intake_path_readable(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.orders o where o.id::text = split_part(p_name,'/',1) and o.status <> 'cancelled'
   and (o.customer_id = (select auth.uid())
     or exists(select 1 from public.providers p where p.id = o.provider_id and p.user_id = (select auth.uid() )))) $$;
revoke execute on function public.intake_path_upload_ok(text), public.intake_path_readable(text) from public, anon;
grant execute on function public.intake_path_upload_ok(text), public.intake_path_readable(text) to authenticated;

drop policy if exists intake_files_insert on storage.objects;
drop policy if exists intake_files_read on storage.objects;
drop policy if exists intake_files_delete on storage.objects;
create policy intake_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'visit-intake' and public.intake_path_upload_ok(name));
create policy intake_files_read on storage.objects for select to authenticated using (bucket_id = 'visit-intake' and public.intake_path_readable(name));
create policy intake_files_delete on storage.objects for delete to authenticated using (bucket_id = 'visit-intake' and public.intake_path_upload_ok(name));

create or replace function public.save_visit_intake(p_order uuid, p_complaint text, p_paths text[], p_consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_paths text[] := coalesce(p_paths,'{}'); x text;
begin
 if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode='42501'; end if;
 if p_consent is not true then raise exception 'لازم توافق على مشاركة الشكوى والصور مع الدكتور' using errcode='42501'; end if;
 if char_length(btrim(coalesce(p_complaint,''))) < 3 then raise exception 'اكتب الشكوى الأول' using errcode='22023'; end if;
 if cardinality(v_paths) > 3 then raise exception 'الحد الأقصى 3 صور' using errcode='22023'; end if;
 if not exists (select 1 from public.orders where id = p_order and customer_id = v_uid and sector = 'clinic' and status in ('new','confirmed')) then
  raise exception 'الحجز غير موجود أو لا يمكن تعديله الآن' using errcode='42501'; end if;
 foreach x in array v_paths loop
  if split_part(x,'/',1) <> p_order::text or not exists (select 1 from storage.objects where bucket_id = 'visit-intake' and name = x) then
   raise exception 'مسار صورة غير صحيح' using errcode='22023'; end if;
 end loop;
 insert into public.visit_intake(order_id, complaint, image_paths, consent_at)
 values (p_order, btrim(p_complaint), v_paths, now())
 on conflict (order_id) do update set complaint = excluded.complaint, image_paths = excluded.image_paths, consent_at = excluded.consent_at;
end $$;

create or replace function public.get_visit_intake(p_order uuid)
returns table(complaint text, image_paths text[], consent_at timestamptz)
language sql stable security definer set search_path = '' as $$
 select i.complaint, i.image_paths, i.consent_at from public.visit_intake i join public.orders o on o.id = i.order_id
 where i.order_id = p_order and o.status <> 'cancelled' and (o.customer_id = (select auth.uid())
   or exists(select 1 from public.providers p where p.id = o.provider_id and p.user_id = (select auth.uid()))) $$;

-- Retention: the Edge Function supabase/functions/intake-retention deletes files through the Storage API (candidates), then removes rows (finish).
create or replace function public.intake_retention_candidates() returns setof text
language sql stable security definer set search_path = '' as $$
 select p from public.visit_intake i join public.orders o on o.id = i.order_id, unnest(i.image_paths) p
 where o.status in ('done','cancelled') and o.updated_at < now() - interval '30 days' $$;
create or replace function public.intake_retention_finish() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
 delete from public.visit_intake i using public.orders o
  where o.id = i.order_id and o.status in ('done','cancelled') and o.updated_at < now() - interval '30 days'
    and not exists (select 1 from storage.objects so where so.bucket_id = 'visit-intake' and so.name = any(i.image_paths));
 get diagnostics n = row_count; return n;
end $$;
revoke all on function public.intake_retention_candidates(), public.intake_retention_finish() from public, anon, authenticated;
grant execute on function public.intake_retention_candidates(), public.intake_retention_finish() to service_role;
revoke execute on function public.save_visit_intake(uuid,text,text[],boolean), public.get_visit_intake(uuid) from public, anon;
grant execute on function public.save_visit_intake(uuid,text,text[],boolean), public.get_visit_intake(uuid) to authenticated;
