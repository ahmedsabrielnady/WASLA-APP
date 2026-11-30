-- TEST only. Internal alert on day 6 after the item reached the merchant. Staff notification and history note only:
-- it never changes the status, the customer's rights or any legal deadline (the law's 7 days are not shortened or extended by it).
alter table public.return_requests add column if not exists internal_alert_at timestamptz;
insert into public.app_settings(key, value) values ('returns_alert_days', '6') on conflict (key) do nothing;

create or replace function public.return_sweep_overdue() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in select id, status, customer_id from public.return_requests where status in ('requested','under_review') and merchant_due_at < pg_catalog.now() for update skip locked loop
    update public.return_requests set status = 'escalated', prev_status = r.status, escalation_reason = 'merchant_late', updated_at = pg_catalog.now() where id = r.id;
    perform public.return_log(r.id, r.status, 'escalated', 'تصعيد تلقائي: التاجر ما ردش في المدة المستهدفة');
    perform public.return_notify(r.customer_id, r.id);
    perform public.return_notify_staff(r.id);
    n := n + 1;
  end loop;
  for r in select id from public.return_requests where status = 'refund_recorded' and referred_at is null and refund_recorded_at < pg_catalog.now() - pg_catalog.make_interval(days => public.return_cfg('returns_confirm_days','7')::integer) for update skip locked loop
    update public.return_requests set referred_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = r.id;
    perform public.return_log(r.id, 'refund_recorded', 'refund_recorded', 'اتحال للدعم: العميل ما أكدش استلام المبلغ');
    perform public.return_notify_staff(r.id);
    n := n + 1;
  end loop;
  -- Day-6 internal alert: the item was handed over to the merchant and no refund is recorded yet.
  for r in select rr.id, rr.status from public.return_requests rr
    where rr.status in ('handed_over','inspected') and rr.internal_alert_at is null
      and exists (select 1 from public.return_events e where e.return_id = rr.id and e.to_status = 'handed_over' and e.created_at < pg_catalog.now() - pg_catalog.make_interval(days => public.return_cfg('returns_alert_days','6')::integer))
    for update of rr skip locked loop
    update public.return_requests set internal_alert_at = pg_catalog.now() where id = r.id;
    perform public.return_log(r.id, r.status, r.status, 'تنبيه داخلي: قرب اليوم السابع من استلام المنتج ولسه مفيش رد مسجل. ده تنبيه من وصلة ومش بيغير أي مدة قانونية.');
    perform public.return_notify_staff(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.return_sweep_overdue() from public, anon, authenticated;

create or replace function public.list_returns() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := (select auth.uid());
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.created_at desc) from (
    select r.id, r.order_id, o.ref as order_ref, p.name as item_name, o.quantity as order_qty, r.qty, r.reason_kind, r.reason_note, r.status, r.outcome, r.escalation_reason,
      r.merchant_due_at, r.handover_note, r.rejection_code, r.rejection_note, r.shipping_payer, r.refund_due_egp, r.refund_recorded_egp, r.dispute_egp, r.refund_recorded_at, r.referred_at, r.created_at, r.updated_at,
      r.photo_paths, r.internal_alert_at,
      (select coalesce(pg_catalog.sum(d.customer_fee_egp), 0)::integer from public.delivery_requests d where d.order_id = o.id) as delivery_fee_egp,
      (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', e.created_at, 'role', e.actor_role, 'from', e.from_status, 'to', e.to_status, 'note', e.note) order by e.id), '[]'::jsonb) from public.return_events e where e.return_id = r.id) as events
    from public.return_requests r join public.orders o on o.id = r.order_id left join public.products p on p.id = o.product_id
    where r.customer_id = v or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = v)
    order by r.created_at desc limit 200) x), '[]'::jsonb);
end $$;
revoke all on function public.list_returns() from public, anon;
grant execute on function public.list_returns() to authenticated;
