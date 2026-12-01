-- wasla-test ONLY. Draft. Owner decision (Ahmed, his Telegram reply "أبوه وصلة تتحمل" at 2026-11-30 14:20 EET to the 13:40 question; recorded in the main thread): Wasla itself bears the refund of the ORIGINAL delivery fee to the customer
-- when the return is for a defect or non-conformity. This is a proposed operating commitment of Wasla, not a legal conclusion, and it is narrow:
--   * change of mind, return shipping and any merchant obligation are NOT covered here;
--   * a partial return (qty < ordered qty) gets no entitlement until the owner chooses an allocation rule;
--   * the fee counts only for delivery requests with status delivered (cancelled or open requests did not collect a fee).
-- No money moves in the database. Staff records that Wasla paid, with the exact due amount, and the customer sees it.
alter table public.return_requests
  add column if not exists wasla_fee_refund_due_egp integer check (wasla_fee_refund_due_egp is null or wasla_fee_refund_due_egp > 0),
  add column if not exists wasla_fee_refund_recorded_egp integer check (wasla_fee_refund_recorded_egp is null or wasla_fee_refund_recorded_egp > 0),
  add column if not exists wasla_fee_refund_recorded_at timestamptz;

create or replace function public.return_paid_delivery_fee(p_order uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.sum(d.customer_fee_egp), 0)::integer from public.delivery_requests d where d.order_id = p_order and d.status = 'delivered' $$;
revoke all on function public.return_paid_delivery_fee(uuid) from public, anon, authenticated;

create or replace function public.merchant_inspect_return(p_return uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; o public.orders%rowtype; v_due integer; v_fee integer;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'handed_over' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_note is not null and char_length(p_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into o from public.orders where id = r.order_id;
  if o.price_egp is null then raise exception 'سعر الطلب غير مسجل. تواصل مع خدمة العملاء' using errcode = '22023'; end if;
  v_due := pg_catalog.round(o.price_egp::numeric * r.qty / o.quantity)::integer;
  -- Wasla-funded refund of the ORIGINAL delivery fee, defect or non-conformity only, whole order line only. A partial return leaves it null: allocation is an open owner decision.
  if r.reason_kind = 'defect' and r.qty = o.quantity then
    v_fee := public.return_paid_delivery_fee(r.order_id);
    if v_fee > 0 then update public.return_requests set wasla_fee_refund_due_egp = v_fee where id = p_return; end if;
  end if;
  update public.return_requests set status = 'inspected', refund_due_egp = v_due, updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'handed_over', 'inspected', p_note);
  perform public.return_notify(r.customer_id, p_return);
end $$;

create or replace function public.list_returns() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := (select auth.uid());
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.created_at desc) from (
    select r.id, r.order_id, o.ref as order_ref, p.name as item_name, o.quantity as order_qty, r.qty, r.reason_kind, r.reason_note, r.status, r.outcome, r.escalation_reason,
      r.merchant_due_at, r.handover_note, r.rejection_code, r.rejection_note, r.shipping_payer, r.refund_due_egp, r.refund_recorded_egp, r.dispute_egp, r.refund_recorded_at, r.referred_at, r.created_at, r.updated_at,
      r.photo_paths, r.internal_alert_at,
      public.return_paid_delivery_fee(o.id) as delivery_fee_egp,
      r.wasla_fee_refund_due_egp, r.wasla_fee_refund_recorded_egp, r.wasla_fee_refund_recorded_at,
      (r.reason_kind = 'defect' and r.qty < o.quantity and public.return_paid_delivery_fee(o.id) > 0) as fee_partial_open,
      (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', e.created_at, 'role', e.actor_role, 'from', e.from_status, 'to', e.to_status, 'note', e.note) order by e.id), '[]'::jsonb) from public.return_events e where e.return_id = r.id) as events
    from public.return_requests r join public.orders o on o.id = r.order_id left join public.products p on p.id = o.product_id
    where r.customer_id = v or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = v)
    order by r.created_at desc limit 200) x), '[]'::jsonb);
end $$;
revoke all on function public.list_returns() from public, anon;
grant execute on function public.list_returns() to authenticated;

create or replace function public.staff_record_fee_refund(p_return uuid, p_amount integer, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  if not public.is_staff() then raise exception 'للموظفين فقط' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
  if r.reason_kind <> 'defect' or r.wasla_fee_refund_due_egp is null then raise exception 'مفيش رد رسوم توصيل مستحق على المرتجع ده' using errcode = '22023'; end if;
  if r.wasla_fee_refund_recorded_egp is not null then raise exception 'رد الرسوم اتسجل قبل كده' using errcode = '22023'; end if;
  if r.status not in ('inspected','refund_recorded','refund_confirmed','closed') or (r.status = 'closed' and r.outcome is distinct from 'refunded') then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_amount is distinct from r.wasla_fee_refund_due_egp then raise exception 'المبلغ لازم يساوي رسوم التوصيل الأصلية (% جنيه)', r.wasla_fee_refund_due_egp using errcode = '22023'; end if;
  update public.return_requests set wasla_fee_refund_recorded_egp = p_amount, wasla_fee_refund_recorded_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, r.status, 'وصلة سجلت رد رسوم التوصيل الأصلية ' || p_amount || ' جنيه من حسابها' || coalesce(': ' || v_note, ''));
  perform public.return_notify(r.customer_id, p_return);
end $$;
revoke all on function public.staff_record_fee_refund(uuid,integer,text) from public, anon, authenticated;
grant execute on function public.staff_record_fee_refund(uuid,integer,text) to authenticated;
