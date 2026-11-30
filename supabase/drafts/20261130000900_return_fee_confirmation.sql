-- wasla-test ONLY. Draft, follows 20261130000800. Recording by staff is NOT proof that the customer received the Wasla delivery-fee refund.
--   * the customer confirms (or disputes) the fee refund separately, like the goods refund;
--   * confirming the goods value does not close a return whose fee refund is still owed, unrecorded, disputed or unconfirmed;
--   * support cannot close such a return by decision until the fee refund is confirmed; a dispute is answered by re-recording with details.
alter table public.return_requests
  add column if not exists wasla_fee_refund_confirmed_at timestamptz,
  add column if not exists wasla_fee_refund_disputed_at timestamptz;

create or replace function public.customer_confirm_return_refund(p_return uuid, p_received boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  r := public.return_load_for_customer(p_return);
  if r.status <> 'refund_recorded' then raise exception 'مفيش مبلغ مسجل ينتظر تأكيدك' using errcode = '22023'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  if p_received then
    update public.return_requests set status = 'refund_confirmed', updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'refund_recorded', 'refund_confirmed', v_note);
    if r.wasla_fee_refund_due_egp is null or r.wasla_fee_refund_confirmed_at is not null then
      update public.return_requests set status = 'closed', outcome = 'refunded', updated_at = pg_catalog.now() where id = p_return;
      perform public.return_log(p_return, 'refund_confirmed', 'closed', 'اتقفل بتأكيد العميل');
    else
      -- Goods value confirmed, but Wasla's delivery-fee refund is still owed or unconfirmed: the return stays open.
      perform public.return_log(p_return, 'refund_confirmed', 'refund_confirmed', 'قيمة السلع اتأكدت. المرتجع مفتوح لحد ما يتأكد رد رسوم التوصيل من وصلة');
      perform public.return_notify_staff(p_return);
    end if;
    perform public.return_notify((select p.user_id from public.orders o join public.providers p on p.id = o.provider_id where o.id = r.order_id), p_return);
  else
    update public.return_requests set status = 'escalated', prev_status = 'refund_recorded', escalation_reason = 'refund_not_received', updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'refund_recorded', 'escalated', coalesce(v_note, 'العميل بيقول إنه ما استلمش المبلغ'));
    perform public.return_notify_staff(p_return);
  end if;
end $$;

create or replace function public.staff_resolve_return(p_return uuid, p_action text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),''); v_to text; v_user uuid;
begin
  if not public.is_staff() then raise exception 'للموظفين فقط' using errcode = '42501'; end if;
  if v_note is null or char_length(v_note) < 3 or char_length(v_note) > 300 then raise exception 'اكتب ملاحظة (من 3 لحد 300 حرف)' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
  if not (r.status = 'escalated' or (r.status = 'refund_recorded' and r.referred_at is not null and p_action = 'close')) then raise exception 'المرتجع مش مصعّد للدعم' using errcode = '22023'; end if;
  if p_action = 'approve' then
    if r.escalation_reason not in ('rejection_disputed','merchant_late') then raise exception 'الموافقة للرفض أو تأخر التاجر بس' using errcode = '22023'; end if;
    update public.return_requests set status = 'approved', handover_note = v_note, prev_status = null, escalation_reason = null, updated_at = pg_catalog.now() where id = p_return; v_to := 'approved';
  elsif p_action = 'send_back' then
    v_to := case r.escalation_reason when 'amount_dispute' then 'inspected' when 'refund_not_received' then 'refund_recorded' else 'under_review' end;
    update public.return_requests set status = v_to, prev_status = null, escalation_reason = null, merchant_due_at = case when v_to = 'under_review' then pg_catalog.now() + pg_catalog.make_interval(hours => public.return_cfg('returns_merchant_hours','48')::integer) else merchant_due_at end,
      refund_recorded_at = case when v_to = 'refund_recorded' then pg_catalog.now() else refund_recorded_at end, referred_at = null, updated_at = pg_catalog.now() where id = p_return;
  elsif p_action = 'close' then
    if r.wasla_fee_refund_due_egp is not null and r.wasla_fee_refund_confirmed_at is null then raise exception 'رسوم التوصيل المستحقة لسه ما اتأكدش ردها. سجّل الرد أو راجع نزاعه الأول' using errcode = '22023'; end if;
    update public.return_requests set status = 'closed', outcome = 'closed_by_support', updated_at = pg_catalog.now() where id = p_return; v_to := 'closed';
  else raise exception 'إجراء غير صالح' using errcode = '22023'; end if;
  perform public.return_log(p_return, r.status, v_to, v_note);
  perform public.return_notify(r.customer_id, p_return);
  perform public.return_notify((select p.user_id from public.orders o join public.providers p on p.id = o.provider_id where o.id = r.order_id), p_return);
end $$;

create or replace function public.staff_record_fee_refund(p_return uuid, p_amount integer, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  if not public.is_staff() then raise exception 'للموظفين فقط' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
  if r.reason_kind <> 'defect' or r.wasla_fee_refund_due_egp is null then raise exception 'مفيش رد رسوم توصيل مستحق على المرتجع ده' using errcode = '22023'; end if;
  if r.wasla_fee_refund_recorded_egp is not null and r.wasla_fee_refund_disputed_at is null then raise exception 'رد الرسوم اتسجل قبل كده' using errcode = '22023'; end if;
  if r.wasla_fee_refund_disputed_at is not null and (v_note is null or char_length(v_note) < 3) then raise exception 'العميل اعترض على رد الرسوم. اكتب تفاصيل الرد (3 حروف على الأقل)' using errcode = '22023'; end if;
  if r.status not in ('inspected','refund_recorded','refund_confirmed','closed') or (r.status = 'closed') then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_amount is distinct from r.wasla_fee_refund_due_egp then raise exception 'المبلغ لازم يساوي رسوم التوصيل الأصلية (% جنيه)', r.wasla_fee_refund_due_egp using errcode = '22023'; end if;
  update public.return_requests set wasla_fee_refund_recorded_egp = p_amount, wasla_fee_refund_recorded_at = pg_catalog.now(), wasla_fee_refund_disputed_at = null, updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, r.status, 'وصلة سجلت رد رسوم التوصيل الأصلية ' || p_amount || ' جنيه من حسابها' || coalesce(': ' || v_note, ''));
  perform public.return_notify(r.customer_id, p_return);
end $$;

create or replace function public.customer_confirm_fee_refund(p_return uuid, p_received boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  r := public.return_load_for_customer(p_return);
  if r.wasla_fee_refund_recorded_egp is null or r.wasla_fee_refund_confirmed_at is not null or r.status = 'closed' then raise exception 'مفيش رد رسوم ينتظر تأكيدك' using errcode = '22023'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  if p_received then
    update public.return_requests set wasla_fee_refund_confirmed_at = pg_catalog.now(), wasla_fee_refund_disputed_at = null, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, r.status, r.status, 'العميل أكد استلام رد رسوم التوصيل');
    if r.status = 'refund_confirmed' then
      update public.return_requests set status = 'closed', outcome = 'refunded', updated_at = pg_catalog.now() where id = p_return;
      perform public.return_log(p_return, 'refund_confirmed', 'closed', 'اتقفل بتأكيد العميل استلام السلع ورسوم التوصيل');
    end if;
    perform public.return_notify((select p.user_id from public.orders o join public.providers p on p.id = o.provider_id where o.id = r.order_id), p_return);
  else
    update public.return_requests set wasla_fee_refund_disputed_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, r.status, r.status, coalesce(v_note, 'العميل بيقول إنه ما استلمش رد رسوم التوصيل'));
    perform public.return_notify_staff(p_return);
  end if;
end $$;
revoke all on function public.customer_confirm_fee_refund(uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.customer_confirm_fee_refund(uuid,boolean,text) to authenticated;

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
      r.wasla_fee_refund_due_egp, r.wasla_fee_refund_recorded_egp, r.wasla_fee_refund_recorded_at, r.wasla_fee_refund_confirmed_at, r.wasla_fee_refund_disputed_at,
      (r.reason_kind = 'defect' and r.qty < o.quantity and public.return_paid_delivery_fee(o.id) > 0) as fee_partial_open,
      (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', e.created_at, 'role', e.actor_role, 'from', e.from_status, 'to', e.to_status, 'note', e.note) order by e.id), '[]'::jsonb) from public.return_events e where e.return_id = r.id) as events
    from public.return_requests r join public.orders o on o.id = r.order_id left join public.products p on p.id = o.product_id
    where r.customer_id = v or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = v)
    order by r.created_at desc limit 200) x), '[]'::jsonb);
end $$;
revoke all on function public.list_returns() from public, anon;
grant execute on function public.list_returns() to authenticated;
