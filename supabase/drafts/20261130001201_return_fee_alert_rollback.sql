-- wasla-test ONLY. Rollback for 20261130001200_return_fee_alert.
-- Restores return_sweep_overdue to the version in 20261130000700 (no fee-alert loop) and drops the alert column.
-- Safe to run after the fee-alert draft: it removes the alert flag only; recorded/confirmed fee columns and the append-only return_events history stay.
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
  -- Internal alert before the legal week runs out (alert only, no status change). Defect: the executive regulation art. 16 counts one week from the day the
  -- consumer approached the supplier, so we count from the request. Change of mind: art. 40 counts 7 days from the day the item is returned, so we count from the handover.
  for r in select rr.id, rr.status from public.return_requests rr
    where rr.status in ('approved','handed_over','inspected') and rr.internal_alert_at is null
      and ((rr.reason_kind = 'defect' and rr.created_at < pg_catalog.now() - pg_catalog.make_interval(days => public.return_cfg('returns_alert_defect_days','5')::integer))
        or (rr.reason_kind = 'change_of_mind' and exists (select 1 from public.return_events e where e.return_id = rr.id and e.to_status = 'handed_over' and e.created_at < pg_catalog.now() - pg_catalog.make_interval(days => public.return_cfg('returns_alert_days','6')::integer))))
    for update of rr skip locked loop
    update public.return_requests set internal_alert_at = pg_catalog.now() where id = r.id;
    perform public.return_log(r.id, r.status, r.status, 'تنبيه داخلي: قربت مهلة الأسبوع المنصوص عليها ولسه مفيش رد مسجل. ده تنبيه من وصلة ومش بيغير أي مدة قانونية.');
    perform public.return_notify_staff(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.return_sweep_overdue() from public, anon, authenticated;
alter table public.return_requests drop column if exists wasla_fee_alert_at;
