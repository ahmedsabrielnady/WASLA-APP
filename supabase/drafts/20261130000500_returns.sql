-- wasla-test ONLY. Draft: return requests for delivered store orders (goods only), with status tracking.
-- Policy text is a DRAFT under legal review. Windows and the shipping-payer rule are settings, not constants.
-- No money moves here: cash on delivery, the merchant records the cash refund and the customer confirms receiving it.
-- Not for production until the legal points are settled and the owner approves the result.
insert into public.app_settings(key, value) values
  ('returns_defect_days','30'), ('returns_mind_days','14'), ('returns_merchant_hours','48'), ('returns_confirm_days','7'), ('returns_mind_shipping','undecided')
on conflict (key) do nothing;

create table if not exists public.return_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  customer_id uuid not null references auth.users(id) on delete restrict,
  qty integer not null check (qty > 0),
  reason_kind text not null check (reason_kind in ('defect','change_of_mind')),
  reason_note text check (reason_note is null or char_length(reason_note) <= 500),
  status text not null default 'requested' check (status in ('requested','under_review','approved','rejected','escalated','handed_over','inspected','refund_recorded','refund_confirmed','closed')),
  outcome text check (outcome is null or outcome in ('refunded','cancelled_by_customer','closed_by_support')),
  prev_status text,
  escalation_reason text check (escalation_reason is null or escalation_reason in ('rejection_disputed','merchant_late','amount_dispute','refund_not_received')),
  merchant_due_at timestamptz,
  handover_note text check (handover_note is null or char_length(handover_note) <= 200),
  rejection_code text,
  rejection_note text check (rejection_note is null or char_length(rejection_note) <= 300),
  shipping_payer text not null default 'undecided' check (shipping_payer in ('merchant','customer','undecided')),
  refund_due_egp integer check (refund_due_egp is null or refund_due_egp >= 0),
  refund_recorded_egp integer check (refund_recorded_egp is null or refund_recorded_egp >= 0),
  dispute_egp integer check (dispute_egp is null or dispute_egp >= 0),
  refund_recorded_at timestamptz,
  referred_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists return_requests_one_active on public.return_requests(order_id) where status <> 'closed';
create index if not exists return_requests_customer on public.return_requests(customer_id, created_at desc);
create index if not exists return_requests_order on public.return_requests(order_id);
create index if not exists return_requests_due on public.return_requests(merchant_due_at) where status in ('requested','under_review');

create table if not exists public.return_events (
  id bigint generated always as identity primary key,
  return_id uuid not null references public.return_requests(id) on delete restrict,
  actor_id uuid,
  actor_role text not null,
  from_status text,
  to_status text not null,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists return_events_return on public.return_events(return_id, id);
-- Append only: nobody edits or removes history, not even through a function by mistake.
create or replace function public.return_events_immutable() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'سجل المرتجع لا يتعدل' using errcode = '42501'; end $$;
drop trigger if exists return_events_no_change on public.return_events;
create trigger return_events_no_change before update or delete on public.return_events for each row execute function public.return_events_immutable();
alter table public.return_requests enable row level security;
alter table public.return_events enable row level security;
revoke all on public.return_requests, public.return_events from public, anon, authenticated;

-- One notification kind for returns.
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid='public.notifications'::regclass and contype='c' and pg_get_constraintdef(oid) like '%order_status%';
  if c is not null then execute format('alter table public.notifications drop constraint %I', c); end if;
  alter table public.notifications add constraint notifications_kind_check check (kind = any (array['order_status','order_scheduled','change_request_applied','change_request_declined','delivery_status','prescription_quote','session_cancelled','session_link','prescription_quote_revised','doctor_note','course_changed','lab_status','lab_result_ready','delivery_new','delivery_assigned','provider_new_order','procedure_requested','procedure_decided','visit_summary_ready','return_update']));
end $$;

create or replace function public.return_cfg(p_key text, p_default text) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = p_key), p_default) $$;
revoke all on function public.return_cfg(text,text) from public, anon, authenticated;

create or replace function public.return_log(p_return uuid, p_from text, p_to text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare v uuid := (select auth.uid()); r text;
begin
  select role into r from public.profiles where id = v;
  insert into public.return_events(return_id, actor_id, actor_role, from_status, to_status, note) values (p_return, v, coalesce(case when v is null then 'system' else r end, 'system'), p_from, p_to, nullif(trim(coalesce(p_note,'')),''));
end $$;
revoke all on function public.return_log(uuid,text,text,text) from public, anon, authenticated;

create or replace function public.return_notify(p_user uuid, p_ref uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin if p_user is not null then insert into public.notifications(user_id, kind, ref_id) values (p_user, 'return_update', p_ref); end if; end $$;
revoke all on function public.return_notify(uuid,uuid) from public, anon, authenticated;

create or replace function public.return_notify_staff(p_ref uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin insert into public.notifications(user_id, kind, ref_id) select id, 'return_update', p_ref from public.profiles where role in ('staff','admin'); end $$;
revoke all on function public.return_notify_staff(uuid) from public, anon, authenticated;

-- Customer: ask to return all or part of one delivered store order line.
create or replace function public.customer_request_return(p_order uuid, p_qty integer, p_kind text, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid := (select auth.uid()); o public.orders%rowtype; v_id uuid; v_done timestamptz; v_days integer; v_used integer; v_payer text;
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if p_kind not in ('defect','change_of_mind') then raise exception 'نوع الطلب غير صالح' using errcode = '22023'; end if;
  if p_note is not null and char_length(p_note) > 500 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into o from public.orders where id = p_order and customer_id = v for update;
  if not found or o.product_id is null then raise exception 'الطلب مش متاح للمرتجع' using errcode = '42501'; end if;
  if o.status <> 'done' then raise exception 'المرتجع بعد تسليم الطلب بس' using errcode = '22023'; end if;
  select max(created_at) into v_done from public.order_events where order_id = p_order and to_status = 'done';
  v_done := coalesce(v_done, o.updated_at);
  v_days := (case when p_kind = 'defect' then public.return_cfg('returns_defect_days','30') else public.return_cfg('returns_mind_days','14') end)::integer;
  if pg_catalog.now() > v_done + pg_catalog.make_interval(days => v_days) then raise exception 'المدة المتاحة للطلب ده انتهت. تواصل مع خدمة العملاء' using errcode = '22023'; end if;
  select coalesce(sum(qty),0) into v_used from public.return_requests where order_id = p_order and (status <> 'closed' or outcome = 'refunded');
  if p_qty is null or p_qty < 1 or p_qty > o.quantity - v_used then raise exception 'الكمية غير صالحة. المتاح للإرجاع: %', greatest(o.quantity - v_used, 0) using errcode = '22023'; end if;
  v_payer := case when p_kind = 'defect' then 'merchant' else case public.return_cfg('returns_mind_shipping','undecided') when 'merchant' then 'merchant' when 'customer' then 'customer' else 'undecided' end end;
  insert into public.return_requests(order_id, customer_id, qty, reason_kind, reason_note, merchant_due_at, shipping_payer)
  values (p_order, v, p_qty, p_kind, nullif(trim(coalesce(p_note,'')),''), pg_catalog.now() + pg_catalog.make_interval(hours => public.return_cfg('returns_merchant_hours','48')::integer), v_payer)
  returning id into v_id;
  perform public.return_log(v_id, null, 'requested', null);
  perform public.return_notify((select user_id from public.providers where id = o.provider_id), v_id);
  return v_id;
exception when unique_violation then raise exception 'فيه طلب مرتجع مفتوح للطلب ده بالفعل' using errcode = '22023';
end $$;

create or replace function public.return_load_for_merchant(p_return uuid) returns public.return_requests
language plpgsql security definer set search_path = '' as $$
declare v uuid := (select auth.uid()); r public.return_requests%rowtype;
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select rr.* into r from public.return_requests rr join public.orders o on o.id = rr.order_id join public.providers p on p.id = o.provider_id where rr.id = p_return and p.user_id = v for update of rr;
  if not found then raise exception 'المرتجع مش متاح' using errcode = '42501'; end if;
  return r;
end $$;
revoke all on function public.return_load_for_merchant(uuid) from public, anon, authenticated;

create or replace function public.return_load_for_customer(p_return uuid) returns public.return_requests
language plpgsql security definer set search_path = '' as $$
declare v uuid := (select auth.uid()); r public.return_requests%rowtype;
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select * into r from public.return_requests where id = p_return and customer_id = v for update;
  if not found then raise exception 'المرتجع مش متاح' using errcode = '42501'; end if;
  return r;
end $$;
revoke all on function public.return_load_for_customer(uuid) from public, anon, authenticated;

create or replace function public.merchant_start_return_review(p_return uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'requested' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  update public.return_requests set status = 'under_review', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, 'under_review', null);
  perform public.return_notify(r.customer_id, p_return);
end $$;

create or replace function public.merchant_review_return(p_return uuid, p_decision text, p_code text default null, p_note text default null, p_handover text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),''); v_hand text := nullif(trim(coalesce(p_handover,'')),'');
begin
  r := public.return_load_for_merchant(p_return);
  if r.status not in ('requested','under_review') then raise exception 'الحالة الحالية لا تسمح بالرد' using errcode = '22023'; end if;
  if p_decision = 'approve' then
    if v_hand is null or char_length(v_hand) > 200 then raise exception 'اكتب طريقة تسليم المنتج (حتى 200 حرف)' using errcode = '22023'; end if;
    update public.return_requests set status = 'approved', handover_note = v_hand, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, r.status, 'approved', null);
  elsif p_decision = 'reject' then
    if r.reason_kind = 'change_of_mind' and p_code not in ('perishable','hygiene_opened','custom_made','condition_changed','cosmetics','sealed_media','jewelry','other_statutory') then raise exception 'رفض تغيير الرأي لازم يستند لاستثناء من القائمة' using errcode = '22023'; end if;
    if r.reason_kind = 'defect' and p_code not in ('no_defect_found','not_this_order','other') then raise exception 'اختار سبب الرفض' using errcode = '22023'; end if;
    if (p_code in ('other','other_statutory') or r.reason_kind = 'defect') and (v_note is null or char_length(v_note) > 300) then raise exception 'اكتب سبب الرفض (حتى 300 حرف)' using errcode = '22023'; end if;
    if v_note is not null and char_length(v_note) > 300 then raise exception 'سبب الرفض أطول من المسموح' using errcode = '22023'; end if;
    update public.return_requests set status = 'rejected', rejection_code = p_code, rejection_note = v_note, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, r.status, 'rejected', coalesce(v_note, p_code));
  else raise exception 'قرار غير صالح' using errcode = '22023'; end if;
  perform public.return_notify(r.customer_id, p_return);
end $$;

create or replace function public.customer_dispute_return(p_return uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  r := public.return_load_for_customer(p_return);
  if r.status <> 'rejected' then raise exception 'الاعتراض على الرفض بس' using errcode = '22023'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  update public.return_requests set status = 'escalated', prev_status = 'rejected', escalation_reason = 'rejection_disputed', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'rejected', 'escalated', coalesce(v_note, 'اعتراض العميل على الرفض'));
  perform public.return_notify_staff(p_return);
end $$;

create or replace function public.customer_cancel_return(p_return uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype;
begin
  r := public.return_load_for_customer(p_return);
  if r.status not in ('requested','under_review','approved') then raise exception 'مينفعش تلغي الطلب في حالته الحالية' using errcode = '22023'; end if;
  update public.return_requests set status = 'closed', outcome = 'cancelled_by_customer', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, 'closed', 'العميل ألغى طلب المرتجع');
end $$;

create or replace function public.merchant_mark_return_received(p_return uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'approved' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  update public.return_requests set status = 'handed_over', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'approved', 'handed_over', null);
  perform public.return_notify(r.customer_id, p_return);
end $$;

-- The entitlement is the value of the returned quantity only: order line total / ordered quantity * returned quantity. The merchant cannot lower it by writing a reason.
create or replace function public.merchant_inspect_return(p_return uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; o public.orders%rowtype; v_due integer;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'handed_over' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_note is not null and char_length(p_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into o from public.orders where id = r.order_id;
  if o.price_egp is null then raise exception 'سعر الطلب غير مسجل. تواصل مع خدمة العملاء' using errcode = '22023'; end if;
  v_due := pg_catalog.round(o.price_egp::numeric * r.qty / o.quantity)::integer;
  update public.return_requests set status = 'inspected', refund_due_egp = v_due, updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'handed_over', 'inspected', p_note);
  perform public.return_notify(r.customer_id, p_return);
end $$;

create or replace function public.merchant_record_return_refund(p_return uuid, p_amount integer) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'inspected' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > r.refund_due_egp then raise exception 'المبلغ لازم يكون من 1 لحد المستحق (% جنيه)', r.refund_due_egp using errcode = '22023'; end if;
  if p_amount = r.refund_due_egp then
    update public.return_requests set status = 'refund_recorded', refund_recorded_egp = p_amount, dispute_egp = 0, refund_recorded_at = pg_catalog.now(), referred_at = null, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'inspected', 'refund_recorded', 'المبلغ المسجل ' || p_amount || ' جنيه');
    perform public.return_notify(r.customer_id, p_return);
  else
    update public.return_requests set status = 'escalated', prev_status = 'inspected', escalation_reason = 'amount_dispute', refund_recorded_egp = p_amount, dispute_egp = r.refund_due_egp - p_amount, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'inspected', 'escalated', 'المبلغ المسجل ' || p_amount || ' من ' || r.refund_due_egp || ' جنيه، والفرق متنازع عليه');
    perform public.return_notify(r.customer_id, p_return);
    perform public.return_notify_staff(p_return);
  end if;
end $$;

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
    update public.return_requests set status = 'closed', outcome = 'refunded', updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'refund_confirmed', 'closed', 'اتقفل بتأكيد العميل');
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
    update public.return_requests set status = 'closed', outcome = 'closed_by_support', updated_at = pg_catalog.now() where id = p_return; v_to := 'closed';
  else raise exception 'إجراء غير صالح' using errcode = '22023'; end if;
  perform public.return_log(p_return, r.status, v_to, v_note);
  perform public.return_notify(r.customer_id, p_return);
  perform public.return_notify((select p.user_id from public.orders o join public.providers p on p.id = o.provider_id where o.id = r.order_id), p_return);
end $$;

-- Timers (run by pg_cron, never by a client). Late merchant: escalate. Late customer confirmation: keep the status and refer to support, never close.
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
      (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', e.created_at, 'role', e.actor_role, 'from', e.from_status, 'to', e.to_status, 'note', e.note) order by e.id), '[]'::jsonb) from public.return_events e where e.return_id = r.id) as events
    from public.return_requests r join public.orders o on o.id = r.order_id left join public.products p on p.id = o.product_id
    where r.customer_id = v or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = v)
    order by r.created_at desc limit 200) x), '[]'::jsonb);
end $$;

revoke all on function public.customer_request_return(uuid,integer,text,text), public.merchant_start_return_review(uuid), public.merchant_review_return(uuid,text,text,text,text), public.customer_dispute_return(uuid,text), public.customer_cancel_return(uuid),
  public.merchant_mark_return_received(uuid), public.merchant_inspect_return(uuid,text), public.merchant_record_return_refund(uuid,integer), public.customer_confirm_return_refund(uuid,boolean,text), public.staff_resolve_return(uuid,text,text), public.list_returns() from public, anon;
grant execute on function public.customer_request_return(uuid,integer,text,text), public.merchant_start_return_review(uuid), public.merchant_review_return(uuid,text,text,text,text), public.customer_dispute_return(uuid,text), public.customer_cancel_return(uuid),
  public.merchant_mark_return_received(uuid), public.merchant_inspect_return(uuid,text), public.merchant_record_return_refund(uuid,integer), public.customer_confirm_return_refund(uuid,boolean,text), public.staff_resolve_return(uuid,text,text), public.list_returns() to authenticated;

select cron.unschedule('returns-sweep') where exists (select 1 from cron.job where jobname = 'returns-sweep');
select cron.schedule('returns-sweep', '*/15 * * * *', 'select public.return_sweep_overdue()');
