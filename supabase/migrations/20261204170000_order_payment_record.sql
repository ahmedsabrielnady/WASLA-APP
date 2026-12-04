-- A digital record of cash payment on every order. Collection stays cash.
-- payment_due_egp = the whole amount the customer hands over: goods plus delivery fee.
-- This is NOT the courier ledger (delivery_payments, what a courier owes or has remitted). Never add the two together.

alter table public.orders
  add column if not exists payment_method text not null default 'cash',
  add column if not exists payment_due_egp integer,
  add column if not exists payment_status text not null default 'due',
  add column if not exists payment_collected_egp integer,
  add column if not exists payment_collected_at timestamptz,
  add column if not exists payment_marked_by uuid,
  add column if not exists payment_auto boolean not null default false,
  add column if not exists payment_note text;

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders add constraint orders_payment_status_check
  check (payment_status in ('due','collected','short','unpaid','void','reversed'));

-- due       : not collected yet (also: order never reached done)
-- collected : the full amount was handed over
-- short     : less than due was handed over (corrected by hand)
-- unpaid    : nothing was handed over (corrected by hand)
-- void      : the order was cancelled before any cash moved
-- reversed  : the order was cancelled after the record said collected; the cash needs a human look

create or replace function public.orders_payment_record()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare v_via_fn boolean := coalesce(current_setting('wasla.pay', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    new.payment_method := 'cash';
    new.payment_status := 'due';
    new.payment_collected_egp := null; new.payment_collected_at := null; new.payment_marked_by := null;
    new.payment_auto := false; new.payment_note := null;
    new.payment_due_egp := case when new.price_egp is null then null else new.price_egp + coalesce(new.delivery_fee_egp, 0) end;
    return new;
  end if;

  -- Direct edits of the payment columns are ignored; only set_order_payment and this trigger change them.
  if not v_via_fn then
    new.payment_method := old.payment_method;
    new.payment_due_egp := old.payment_due_egp;
    new.payment_status := old.payment_status;
    new.payment_collected_egp := old.payment_collected_egp;
    new.payment_collected_at := old.payment_collected_at;
    new.payment_marked_by := old.payment_marked_by;
    new.payment_auto := old.payment_auto;
    new.payment_note := old.payment_note;
  end if;

  -- The due amount follows the price until cash has moved (quoted services get their price later).
  if new.payment_status = 'due' then
    new.payment_due_egp := case when new.price_egp is null then null else new.price_egp + coalesce(new.delivery_fee_egp, 0) end;
  end if;

  if new.status is distinct from old.status and not v_via_fn then
    if new.status = 'done' and new.payment_status = 'due' and new.payment_due_egp is not null then
      new.payment_status := 'collected';
      new.payment_collected_egp := new.payment_due_egp;
      new.payment_collected_at := now();
      new.payment_marked_by := auth.uid();
      new.payment_auto := true;
    elsif new.status = 'cancelled' then
      if new.payment_status = 'due' then
        new.payment_status := 'void';
      elsif new.payment_status in ('collected','short') then
        new.payment_status := 'reversed';
        new.payment_note := coalesce(new.payment_note || ' · ', '') || 'اتلغى بعد التحصيل: راجع الفلوس';
      end if;
    elsif old.status = 'done' and new.status <> 'done' and new.payment_auto and new.payment_status = 'collected' then
      -- done was marked by mistake: the automatic record steps back
      new.payment_status := 'due';
      new.payment_collected_egp := null; new.payment_collected_at := null; new.payment_marked_by := null;
      new.payment_auto := false;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists orders_zz_payment_record on public.orders;
create trigger orders_zz_payment_record before insert or update on public.orders
  for each row execute function public.orders_payment_record();

-- The one exception path: the order's own merchant, or an admin, records a different amount.
create or replace function public.set_order_payment(p_order uuid, p_collected_egp integer, p_note text default null)
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare v_uid uuid := auth.uid(); v_role text; v_o public.orders%rowtype; v_ok boolean := false; v_status text;
begin
  if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode='42501'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'الطلب غير موجود' using errcode='P0002'; end if;
  select role into v_role from public.profiles where id = v_uid;
  if v_role in ('admin','staff') then v_ok := true;
  elsif v_o.provider_id is not null and exists (select 1 from public.providers p where p.id = v_o.provider_id and p.user_id = v_uid) then v_ok := true;
  end if;
  if not v_ok then raise exception 'غير مصرح' using errcode='42501'; end if;
  if v_o.status <> 'done' then raise exception 'سجل التحصيل بعد تسليم الطلب فقط' using errcode='22023'; end if;
  if v_o.payment_due_egp is null then raise exception 'المبلغ المستحق غير محدد' using errcode='22023'; end if;
  if p_collected_egp is null or p_collected_egp < 0 or p_collected_egp > v_o.payment_due_egp * 2 then
    raise exception 'المبلغ غير صحيح' using errcode='22023';
  end if;
  v_status := case when p_collected_egp = 0 then 'unpaid' when p_collected_egp < v_o.payment_due_egp then 'short' else 'collected' end;
  perform set_config('wasla.pay', '1', true);
  update public.orders set payment_status = v_status, payment_collected_egp = p_collected_egp,
    payment_collected_at = now(), payment_marked_by = v_uid, payment_auto = false,
    payment_note = nullif(left(trim(coalesce(p_note,'')), 200), '')
  where id = p_order;
end $$;
revoke all on function public.set_order_payment(uuid, integer, text) from public, anon;
grant execute on function public.set_order_payment(uuid, integer, text) to authenticated;

-- Admin view: per day and per merchant. Order cash only. The courier ledger is a different number.
create or replace function public.admin_payment_summary(p_days integer default 14)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare v_role text; v_since timestamptz := now() - (greatest(1, least(coalesce(p_days,14), 90)) || ' days')::interval;
begin
  select role into v_role from profiles where id = auth.uid();
  if v_role is distinct from 'admin' then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'days', p_days,
    'totals', (select jsonb_build_object(
        'due_egp', coalesce(sum(payment_due_egp) filter (where payment_status <> 'void'), 0),
        'collected_egp', coalesce(sum(payment_collected_egp) filter (where payment_status in ('collected','short','reversed')), 0),
        'open_egp', coalesce(sum(payment_due_egp) filter (where payment_status = 'due' and status <> 'cancelled'), 0),
        'void_egp', coalesce(sum(payment_due_egp) filter (where payment_status = 'void'), 0),
        'reversed_count', count(*) filter (where payment_status = 'reversed'),
        'corrected_count', count(*) filter (where payment_status in ('short','unpaid') or (payment_status = 'collected' and not payment_auto and payment_collected_at is not null)))
      from orders where created_at >= v_since),
    'days_rows', coalesce((select jsonb_agg(d order by d.day desc) from (
        select (created_at at time zone 'Africa/Cairo')::date as day, count(*)::int as orders,
          coalesce(sum(payment_due_egp) filter (where payment_status <> 'void'), 0)::int as due_egp,
          coalesce(sum(payment_collected_egp) filter (where payment_status in ('collected','short','reversed')), 0)::int as collected_egp,
          coalesce(sum(payment_due_egp) filter (where payment_status = 'due' and status <> 'cancelled'), 0)::int as open_egp
        from orders where created_at >= v_since group by 1) d), '[]'::jsonb),
    'merchants', coalesce((select jsonb_agg(m order by m.due_egp desc) from (
        select coalesce(p.display_name, 'بدون متجر') as name, count(*)::int as orders,
          coalesce(sum(o.payment_due_egp) filter (where o.payment_status <> 'void'), 0)::int as due_egp,
          coalesce(sum(o.payment_collected_egp) filter (where o.payment_status in ('collected','short','reversed')), 0)::int as collected_egp,
          coalesce(sum(o.payment_due_egp) filter (where o.payment_status = 'due' and o.status <> 'cancelled'), 0)::int as open_egp,
          count(*) filter (where o.payment_status in ('short','unpaid'))::int as corrected
        from orders o left join providers p on p.id = o.provider_id where o.created_at >= v_since
        group by 1 order by 3 desc limit 30) m), '[]'::jsonb)
  );
end $$;
revoke all on function public.admin_payment_summary(integer) from public, anon;
grant execute on function public.admin_payment_summary(integer) to authenticated;

-- Existing orders: fill the due amount; done orders read as collected by the system.
select set_config('wasla.pay', '1', true);
update public.orders set payment_due_egp = case when price_egp is null then null else price_egp + coalesce(delivery_fee_egp, 0) end where payment_due_egp is null;
update public.orders set payment_status = 'collected', payment_collected_egp = payment_due_egp,
  payment_collected_at = coalesce(updated_at, created_at), payment_auto = true
  where status = 'done' and payment_due_egp is not null and payment_status = 'due';
update public.orders set payment_status = 'void' where status = 'cancelled' and payment_status = 'due';
