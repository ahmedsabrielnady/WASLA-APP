-- wasla-test ONLY. Draft, NOT applied. Pending the owner's decision on the operating model (proposed by main to Ahmed, no answer yet).
-- Model under review: admin hands the fee amount to the courier as custody (عهدة) before the visit; the custody closes on the customer's confirmation;
-- if the customer did not receive it, the custody stays open until the courier returns the amount to admin. Nothing here moves money: it records custody only.
-- Deliberately out of scope: netting against courier_pay_egp, any service fee, any automatic assumption that the customer received the cash.
create table if not exists public.return_fee_custody (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  return_id uuid not null references public.return_requests(id) on delete restrict,
  courier_id uuid references public.profiles(id) on delete restrict,
  amount_egp numeric(10,2) not null check (amount_egp > 0),
  status text not null default 'with_courier' check (status in ('with_courier','delivered','returned')),
  issued_by uuid not null references public.profiles(id) on delete restrict,
  issued_at timestamptz not null default pg_catalog.now(),
  closed_at timestamptz,
  note text check (note is null or char_length(note) <= 300)
);
create index if not exists return_fee_custody_return_idx on public.return_fee_custody (return_id);
create index if not exists return_fee_custody_courier_idx on public.return_fee_custody (courier_id) where status = 'with_courier';
alter table public.return_fee_custody enable row level security;
-- Only the fee already recorded on the return can be handed over, and only once at a time.
create unique index if not exists return_fee_custody_open_idx on public.return_fee_custody (return_id) where status = 'with_courier';

create or replace function public.staff_issue_fee_custody(p_return uuid, p_courier uuid, p_amount numeric, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.return_requests; v_id uuid;
begin
  if not public.is_staff() then raise exception 'الصلاحية للموظفين فقط' using errcode = '42501'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
  if r.wasla_fee_refund_recorded_egp is null then raise exception 'سجل رد الرسوم الأول قبل تسليم العهدة' using errcode = '22023'; end if;
  if p_amount is distinct from r.wasla_fee_refund_recorded_egp then raise exception 'العهدة لازم تساوي رد الرسوم المسجل (%)', r.wasla_fee_refund_recorded_egp using errcode = '22023'; end if;
  insert into public.return_fee_custody (return_id, courier_id, amount_egp, issued_by, note)
    values (p_return, p_courier, p_amount, auth.uid(), pg_catalog.nullif(pg_catalog.btrim(coalesce(p_note,'')), '')) returning id into v_id;
  perform public.return_log(r.id, r.status, r.status, 'تسليم عهدة رد الرسوم للمندوب من الإدارة. ده تسجيل عهدة، مش إثبات استلام العميل.');
  perform public.return_notify_staff(r.id);
  return v_id;
end $$;

create or replace function public.staff_close_fee_custody(p_custody uuid, p_outcome text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.return_fee_custody; r public.return_requests;
begin
  if not public.is_staff() then raise exception 'الصلاحية للموظفين فقط' using errcode = '42501'; end if;
  if p_outcome not in ('delivered','returned') then raise exception 'اختار نتيجة العهدة' using errcode = '22023'; end if;
  select * into c from public.return_fee_custody where id = p_custody for update;
  if not found then raise exception 'العهدة مش موجودة' using errcode = '22023'; end if;
  if c.status <> 'with_courier' then raise exception 'العهدة اتقفلت قبل كده' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = c.return_id;
  update public.return_fee_custody set status = p_outcome, closed_at = pg_catalog.now(),
    note = coalesce(pg_catalog.nullif(pg_catalog.btrim(coalesce(p_note,'')), ''), note) where id = p_custody;
  perform public.return_log(r.id, r.status, r.status, case when p_outcome = 'returned'
    then 'رجعت عهدة رد الرسوم للإدارة. ده مش تأكيد استلام من العميل.'
    else 'عهدة رد الرسوم اتقفلت كمُسلّمة للمندوب.' end);
  perform public.return_notify_staff(r.id);
end $$;

-- The customer's own confirmation is what closes the delivery side; it never happens by silence.
create or replace function public.return_fee_custody_mark_delivered() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.wasla_fee_refund_confirmed_at is not null and old.wasla_fee_refund_confirmed_at is null then
    update public.return_fee_custody set status = 'delivered', closed_at = pg_catalog.now()
      where return_id = new.id and status = 'with_courier';
  end if;
  return new;
end $$;
drop trigger if exists return_fee_custody_delivered on public.return_requests;
create trigger return_fee_custody_delivered after update on public.return_requests
  for each row execute function public.return_fee_custody_mark_delivered();

revoke all on function public.staff_issue_fee_custody(uuid, uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.staff_close_fee_custody(uuid, text, text) from public, anon, authenticated;
revoke all on function public.return_fee_custody_mark_delivered() from public, anon, authenticated;
grant execute on function public.staff_issue_fee_custody(uuid, uuid, numeric, text) to authenticated;
grant execute on function public.staff_close_fee_custody(uuid, text, text) to authenticated;
