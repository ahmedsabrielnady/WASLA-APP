-- TEST only. Draft: return photos (private bucket), delivery fee shown for review (never auto-refunded), customer can keep another amount open.
alter table public.return_requests add column if not exists photo_paths text[] not null default '{}';
alter table public.return_requests drop constraint if exists return_photo_count;
alter table public.return_requests add constraint return_photo_count check (cardinality(photo_paths) <= 3);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('return-photos', 'return-photos', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'];

create or replace function public.return_photo_upload_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_name ~ '^[0-9a-f-]{36}/[1-3]\.jpg$' and exists (
    select 1 from public.return_requests r
    where r.id::text = split_part(p_name, '/', 1) and r.customer_id = (select auth.uid()) and r.status in ('requested','under_review'));
$$;
create or replace function public.return_photo_readable(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_name ~ '^[0-9a-f-]{36}/[1-3]\.jpg$' and exists (
    select 1 from public.return_requests r join public.orders o on o.id = r.order_id
    where r.id::text = split_part(p_name, '/', 1)
      and (r.customer_id = (select auth.uid()) or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = (select auth.uid()))));
$$;
revoke all on function public.return_photo_upload_ok(text), public.return_photo_readable(text) from public, anon;
grant execute on function public.return_photo_upload_ok(text), public.return_photo_readable(text) to authenticated;

drop policy if exists return_photos_insert on storage.objects;
drop policy if exists return_photos_read on storage.objects;
drop policy if exists return_photos_delete on storage.objects;
create policy return_photos_insert on storage.objects for insert to authenticated with check (bucket_id = 'return-photos' and public.return_photo_upload_ok(name));
create policy return_photos_read on storage.objects for select to authenticated using (bucket_id = 'return-photos' and public.return_photo_readable(name));
create policy return_photos_delete on storage.objects for delete to authenticated using (bucket_id = 'return-photos' and public.return_photo_upload_ok(name));

create or replace function public.customer_attach_return_photos(p_return uuid, p_paths text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; x text; n integer := coalesce(cardinality(p_paths), 0);
begin
  r := public.return_load_for_customer(p_return);
  if r.status not in ('requested','under_review') then raise exception 'الصور بتتضاف قبل رد التاجر بس' using errcode = '22023'; end if;
  if n > 3 then raise exception 'أقصى عدد صور 3' using errcode = '22023'; end if;
  foreach x in array coalesce(p_paths, '{}') loop
    if x !~ ('^' || p_return::text || '/[1-3]\.jpg$') or not exists (select 1 from storage.objects where bucket_id = 'return-photos' and name = x) then
      raise exception 'مسار الصورة غير صالح' using errcode = '22023';
    end if;
  end loop;
  update public.return_requests set photo_paths = coalesce(p_paths, '{}'), updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, r.status, 'العميل ضاف ' || n || ' صور');
end $$;
revoke all on function public.customer_attach_return_photos(uuid, text[]) from public, anon;
grant execute on function public.customer_attach_return_photos(uuid, text[]) to authenticated;

-- The customer got the goods value but says another amount (for example delivery fee) is still owed: keep it open for support.
create or replace function public.customer_flag_return_other_amount(p_return uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  r := public.return_load_for_customer(p_return);
  if r.status <> 'refund_recorded' then raise exception 'مفيش مبلغ مسجل ينتظر تأكيدك' using errcode = '22023'; end if;
  if v_note is null or char_length(v_note) < 3 or char_length(v_note) > 300 then raise exception 'اكتب المبلغ أو السبب (3 إلى 300 حرف)' using errcode = '22023'; end if;
  update public.return_requests set status = 'escalated', prev_status = 'refund_recorded', escalation_reason = 'amount_dispute', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'refund_recorded', 'escalated', 'العميل استلم قيمة الأصناف وبيقول فيه مبلغ تاني مستحق: ' || v_note);
  perform public.return_notify_staff(p_return);
end $$;
revoke all on function public.customer_flag_return_other_amount(uuid, text) from public, anon;
grant execute on function public.customer_flag_return_other_amount(uuid, text) to authenticated;

create or replace function public.list_returns() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := (select auth.uid());
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.created_at desc) from (
    select r.id, r.order_id, o.ref as order_ref, p.name as item_name, o.quantity as order_qty, r.qty, r.reason_kind, r.reason_note, r.status, r.outcome, r.escalation_reason,
      r.merchant_due_at, r.handover_note, r.rejection_code, r.rejection_note, r.shipping_payer, r.refund_due_egp, r.refund_recorded_egp, r.dispute_egp, r.refund_recorded_at, r.referred_at, r.created_at, r.updated_at,
      r.photo_paths,
      (select coalesce(pg_catalog.sum(d.customer_fee_egp), 0)::integer from public.delivery_requests d where d.order_id = o.id) as delivery_fee_egp,
      (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', e.created_at, 'role', e.actor_role, 'from', e.from_status, 'to', e.to_status, 'note', e.note) order by e.id), '[]'::jsonb) from public.return_events e where e.return_id = r.id) as events
    from public.return_requests r join public.orders o on o.id = r.order_id left join public.products p on p.id = o.product_id
    where r.customer_id = v or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = v)
    order by r.created_at desc limit 200) x), '[]'::jsonb);
end $$;
revoke all on function public.list_returns() from public, anon;
grant execute on function public.list_returns() to authenticated;
