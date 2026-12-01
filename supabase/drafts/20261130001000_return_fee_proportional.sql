-- wasla-test ONLY. Draft. Owner decision (Ahmed, Telegram 39459985 at 2026-11-30 14:41 EET, answering the 14:37 question with the half-quantity / 20 EGP / 10 EGP example: "تمام صح كده"):
-- for a defect or non-conformity return of PART of the ordered quantity, Wasla refunds the ORIGINAL delivery fee in proportion to the returned quantity.
-- Unchanged: change of mind, return shipping and merchant obligations are outside this commitment; only delivery requests with status delivered count as collected fee.
-- Rounding: the proportional share is rounded to the nearest whole pound (half up); a share that rounds to 0 sets no due.
-- No money moves in the database. Staff records that Wasla paid, with the exact due amount, and the customer confirms or disputes receipt.

create or replace function public.merchant_inspect_return(p_return uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; o public.orders%rowtype; v_due integer; v_fee integer; v_share integer;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'handed_over' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_note is not null and char_length(p_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into o from public.orders where id = r.order_id;
  if o.price_egp is null then raise exception 'سعر الطلب غير مسجل. تواصل مع خدمة العملاء' using errcode = '22023'; end if;
  v_due := pg_catalog.round(o.price_egp::numeric * r.qty / o.quantity)::integer;
  -- Wasla-funded refund of the ORIGINAL delivery fee, defect or non-conformity only, in proportion to the returned quantity.
  if r.reason_kind = 'defect' then
    v_fee := public.return_paid_delivery_fee(r.order_id);
    if v_fee > 0 then
      v_share := pg_catalog.round(v_fee::numeric * r.qty / o.quantity)::integer;
      if v_share >= 1 then update public.return_requests set wasla_fee_refund_due_egp = v_share where id = p_return; end if;
    end if;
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
      r.wasla_fee_refund_confirmed_at, r.wasla_fee_refund_disputed_at,
      (r.reason_kind = 'defect' and public.return_paid_delivery_fee(o.id) > 0 and r.wasla_fee_refund_due_egp is null) as fee_partial_open,
      (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', e.created_at, 'role', e.actor_role, 'from', e.from_status, 'to', e.to_status, 'note', e.note) order by e.id), '[]'::jsonb) from public.return_events e where e.return_id = r.id) as events
    from public.return_requests r join public.orders o on o.id = r.order_id left join public.products p on p.id = o.product_id
    where r.customer_id = v or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = v)
    order by r.created_at desc limit 200) x), '[]'::jsonb);
end $$;
revoke all on function public.list_returns() from public, anon;
grant execute on function public.list_returns() to authenticated;
