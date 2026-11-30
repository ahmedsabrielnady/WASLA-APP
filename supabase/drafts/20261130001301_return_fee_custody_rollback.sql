-- wasla-test ONLY. Rollback for 20261130001300_return_fee_custody.
-- Drops the custody table and its functions, and restores list_returns to the 20261130001000 version (no custody fields).
drop trigger if exists return_fee_custody_delivered on public.return_requests;
drop function if exists public.return_fee_custody_mark_delivered();
drop function if exists public.staff_return_fee_custody(uuid, uuid, text);
drop function if exists public.staff_issue_fee_custody(uuid, uuid, numeric, text);
drop table if exists public.return_fee_custody;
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
