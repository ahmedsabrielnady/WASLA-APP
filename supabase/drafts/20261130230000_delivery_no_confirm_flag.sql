x- wasla-test ONLY. Draft, not a production migration.
-- Product decision (delegated, 2026-11-30): a delivered request the customer never confirmed is
-- marked «مسلَّم بدون تأكيد» in the operations view after 7 days. No money moves, nothing is
-- auto-confirmed, and courier pay is not held. The flag itself is derived in the UI from the
-- delivered timestamp; this draft only stores that timestamp honestly instead of inferring it.
-- Requires: 20261125000100 (delivery_requests) and 20261130220000 (customer_confirmed_at).

-- 1. when the courier actually marked it delivered (updated_at moves for other reasons, e.g. confirmation)
alter table public.delivery_requests add column if not exists delivered_at timestamptz;

-- 2. backfill existing delivered rows from updated_at (best available proxy before this column existed)
update public.delivery_requests
   set delivered_at = updated_at
 where status = 'delivered' and delivered_at is null;

-- 3. stamp it on the transition only, never overwrite it later
create or replace function public.courier_set_delivery_status(p_request uuid, p_to text)
returns void language plpgsql security definer set search_path = '' as $function$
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
