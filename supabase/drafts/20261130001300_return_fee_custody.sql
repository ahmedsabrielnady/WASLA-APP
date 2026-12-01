-- wasla-test ONLY. Draft, NOT applied. Pending the owner's decision on the operating model (proposed to Ahmed, no answer yet).
-- Model under review: admin hands the fee amount to the courier as custody (عهدة) before the visit, and that happens BEFORE the customer gets the cash.
-- Stages are separate and must not be collapsed into one:
--   1) allocation: the approved due on the return (wasla_fee_refund_due_egp) is what caps custody.
--   2) handover to the courier: staff issues custody, capped by the approved due, and only while nothing is recorded as paid yet (no double payout).
--   3) recording that the customer got the cash: the existing staff fee record (wasla_fee_refund_recorded_egp), which needs no custody row.
--   4) the customer's own confirmation: the only thing that marks custody delivered.
-- If the customer says the cash did not arrive, the custody stays open until the courier returns it to admin, and that return needs a receiver and a note.
-- Nothing here moves money; it records custody only.
-- Out of scope on purpose: netting against courier_pay_egp, any service fee, any assumption that silence means receipt.
-- Wasla funds this refund from its own money. The custody is never issued against the merchant's refund columns and never reduces what the merchant owes.
create table if not exists public.return_fee_custody (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  return_id uuid not null references public.return_requests(id) on delete restrict,
  courier_id uuid references public.providers(id) on delete restrict,
  amount_egp numeric(10,2) not null check (amount_egp > 0),
  status text not null default 'with_courier' check (status in ('with_courier','delivered','returned')),
  issued_by uuid not null references public.profiles(id) on delete restrict,
  issued_at timestamptz not null default pg_catalog.now(),
  delivered_at timestamptz,
  returned_at timestamptz,
  returned_to uuid references public.profiles(id) on delete restrict,
  close_note text check (close_note is null or char_length(close_note) <= 300)
);
-- One custody at a time per return, and the sum of all custody rows can never exceed the approved due on that return.
create unique index if not exists return_fee_custody_open_idx on public.return_fee_custody (return_id) where status = 'with_courier';
create index if not exists return_fee_custody_return_idx on public.return_fee_custody (return_id);
create index if not exists return_fee_custody_courier_idx on public.return_fee_custody (courier_id) where status = 'with_courier';
alter table public.return_fee_custody enable row level security;

create or replace function public.staff_issue_fee_custody(p_return uuid, p_courier uuid, p_amount numeric, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.return_requests; v_id uuid; v_open numeric; v_all numeric;
begin
  if not public.is_staff() then raise exception 'الصلاحية للموظفين فقط' using errcode = '42501'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
  if r.wasla_fee_refund_due_egp is null or r.wasla_fee_refund_due_egp <= 0 then raise exception 'مفيش رد رسوم معتمد على المرتجع ده' using errcode = '22023'; end if;
  if r.wasla_fee_refund_recorded_egp is not null then raise exception 'رد الرسوم اتسجل مدفوع بالفعل. ممنوع صرف تاني' using errcode = '22023'; end if;
  if p_courier is null then raise exception 'اختار المندوب' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > r.wasla_fee_refund_due_egp then raise exception 'العهدة لازم تكون أكبر من صفر وفي حدود المستحق المعتمد (%)', r.wasla_fee_refund_due_egp using errcode = '22023'; end if;
  select coalesce(sum(amount_egp), 0) into v_all from public.return_fee_custody where return_id = p_return;
  if v_all + p_amount > r.wasla_fee_refund_due_egp then raise exception 'مجموع العهد أكبر من المستحق المعتمد (%)', r.wasla_fee_refund_due_egp using errcode = '22023'; end if;
  select amount_egp into v_open from public.return_fee_custody where return_id = p_return and status = 'with_courier' for update;
  if found then raise exception 'فيه عهدة نشطة على المرتجع ده. اقفلها الأول' using errcode = '22023'; end if;
  insert into public.return_fee_custody (return_id, courier_id, amount_egp, issued_by, close_note)
    values (p_return, p_courier, p_amount, auth.uid(), nullif(pg_catalog.btrim(coalesce(p_note,'')), ''::text)) returning id into v_id;
  perform public.return_log(r.id, r.status, r.status, 'تسليم عهدة رد الرسوم للمندوب من الإدارة (من حساب وصلة، مش من فلوس التاجر). ده تسجيل عهدة، مش إثبات استلام العميل.');
  perform public.return_notify_staff(r.id);
  return v_id;
end $$;

-- The only staff-side close is "returned to admin". "Delivered" is written by the customer's confirmation trigger below, never by staff.
create or replace function public.staff_return_fee_custody(p_custody uuid, p_received_by uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.return_fee_custody; r public.return_requests; v_note text := pg_catalog.btrim(coalesce(p_note,''));
begin
  if not public.is_staff() then raise exception 'الصلاحية للموظفين فقط' using errcode = '42501'; end if;
  if p_received_by is null then raise exception 'سجل مين استلم العهدة في الإدارة' using errcode = '22023'; end if;
  if char_length(v_note) < 5 then raise exception 'اكتب إثبات رجوع العهدة (5 حروف على الأقل)' using errcode = '22023'; end if;
  select * into c from public.return_fee_custody where id = p_custody for update;
  if not found then raise exception 'العهدة مش موجودة' using errcode = '22023'; end if;
  if c.status <> 'with_courier' then raise exception 'العهدة اتقفلت قبل كده' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = c.return_id;
  update public.return_fee_custody set status = 'returned', returned_at = pg_catalog.now(), returned_to = p_received_by, close_note = v_note where id = p_custody;
  perform public.return_log(r.id, r.status, r.status, 'رجعت عهدة رد الرسوم للإدارة بإثبات استلام. ده مش تأكيد استلام من العميل، والمرتجع بيفضل زي ما هو.');
  perform public.return_notify_staff(r.id);
end $$;

-- Delivered is set by the customer's own confirmation only. A dispute or silence leaves the custody open.
create or replace function public.return_fee_custody_mark_delivered() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.wasla_fee_refund_confirmed_at is not null and old.wasla_fee_refund_confirmed_at is null then
    update public.return_fee_custody set status = 'delivered', delivered_at = pg_catalog.now()
      where return_id = new.id and status = 'with_courier';
  end if;
  return new;
end $$;
drop trigger if exists return_fee_custody_delivered on public.return_requests;
create trigger return_fee_custody_delivered after update on public.return_requests
  for each row execute function public.return_fee_custody_mark_delivered();

revoke all on function public.staff_issue_fee_custody(uuid, uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.staff_return_fee_custody(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.return_fee_custody_mark_delivered() from public, anon, authenticated;
grant execute on function public.staff_issue_fee_custody(uuid, uuid, numeric, text) to authenticated;
grant execute on function public.staff_return_fee_custody(uuid, uuid, text) to authenticated;

-- Staff and customer cards need the custody state with the return, so list_returns carries it.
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
      (select pg_catalog.jsonb_build_object('id', c.id, 'status', c.status, 'amount', c.amount_egp, 'courier_name', cp.display_name, 'issued_at', c.issued_at, 'delivered_at', c.delivered_at, 'returned_at', c.returned_at, 'returned_to_name', rp.display_name, 'close_note', c.close_note)
        from public.return_fee_custody c left join public.providers cp on cp.id = c.courier_id left join public.profiles rp on rp.id = c.returned_to
        where c.return_id = r.id order by c.issued_at desc limit 1) as fee_custody,
      (select coalesce(pg_catalog.sum(c2.amount_egp), 0) from public.return_fee_custody c2 where c2.return_id = r.id) as fee_custody_total,
      (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', e.created_at, 'role', e.actor_role, 'from', e.from_status, 'to', e.to_status, 'note', e.note) order by e.id), '[]'::jsonb) from public.return_events e where e.return_id = r.id) as events
    from public.return_requests r join public.orders o on o.id = r.order_id left join public.products p on p.id = o.product_id
    where r.customer_id = v or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = v)
    order by r.created_at desc limit 200) x), '[]'::jsonb);
end $$;
revoke all on function public.list_returns() from public, anon;
grant execute on function public.list_returns() to authenticated;

-- A return can raise more than one custody event, so the staff notice must not fail on a repeat.
create or replace function public.return_notify_staff(p_ref uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications(user_id, kind, ref_id) select id, 'return_update', p_ref from public.profiles where role in ('staff','admin') on conflict do nothing;
end $$;
revoke all on function public.return_notify_staff(uuid) from public, anon, authenticated;

-- The courier is a providers row, not a profile.
alter table public.return_fee_custody drop constraint if exists return_fee_custody_courier_id_fkey;
alter table public.return_fee_custody add constraint return_fee_custody_courier_id_fkey foreign key (courier_id) references public.providers(id) on delete restrict;
