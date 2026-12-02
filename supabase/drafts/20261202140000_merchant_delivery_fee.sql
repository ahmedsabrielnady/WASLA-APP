-- wasla-test ONLY. Merchant-delivered store orders.
-- Owner decision relayed by the main agent: the delivery fee is shown digitally on the
-- platform, but the money is cash between the customer and the driver. It never passes
-- through Wasla and it never enters the commission ledger.

alter table public.providers add column if not exists delivery_fee_egp integer not null default 0;
alter table public.providers drop constraint if exists providers_delivery_fee_check;
alter table public.providers add constraint providers_delivery_fee_check check (delivery_fee_egp >= 0 and delivery_fee_egp <= 500);

alter table public.orders add column if not exists delivery_fee_egp integer not null default 0;
alter table public.orders drop constraint if exists orders_delivery_fee_check;
alter table public.orders add constraint orders_delivery_fee_check check (delivery_fee_egp >= 0 and delivery_fee_egp <= 500);

-- An order states the fee that was on screen when the customer confirmed it, copied from the
-- merchant's current fee at that moment. Later fee changes do not rewrite past orders.
create or replace function public.orders_stamp_delivery_fee() returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if new.sector = 'store' and new.provider_id is not null then
    select coalesce(p.delivery_fee_egp, 0) into new.delivery_fee_egp
      from public.providers p where p.id = new.provider_id;
  end if;
  return new;
end $function$;
drop trigger if exists orders_stamp_delivery_fee on public.orders;
create trigger orders_stamp_delivery_fee before insert on public.orders
  for each row execute function public.orders_stamp_delivery_fee();

-- Out for delivery, between in_progress and done, for a merchant who drives it himself.
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status = any (array['new','quoted','confirmed','in_progress','out_for_delivery','done','cancelled']));

insert into public.order_status_transitions(from_status, to_status, actor_scope)
select v.f, v.t, v.a from (values
  ('in_progress','out_for_delivery','provider'),
  ('out_for_delivery','done','provider'),
  ('in_progress','out_for_delivery','staff'),
  ('out_for_delivery','done','staff'),
  ('out_for_delivery','cancelled','staff')
) v(f,t,a)
where not exists (select 1 from public.order_status_transitions x where x.from_status=v.f and x.to_status=v.t and x.actor_scope=v.a);

create or replace function public.provider_set_order_status_v2(p_order uuid, p_to text, p_note text default null) returns void
language plpgsql security definer set search_path to '' as $function$
declare v_uid uuid := (select auth.uid()); v_provider_id uuid; v_order public.orders%rowtype;
begin
  if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode='42501'; end if;
  if p_to not in ('in_progress','out_for_delivery','done') then raise exception 'الحالة المطلوبة غير مسموحة' using errcode='22023'; end if;
  select id into v_provider_id from public.providers where user_id=v_uid and approved=true and active=true and is_test=false;
  if v_provider_id is null then raise exception 'مقدم الخدمة غير معتمد أو غير نشط' using errcode='42501'; end if;
  select * into v_order from public.orders where id=p_order for update;
  if not found then raise exception 'الطلب غير موجود' using errcode='P0002'; end if;
  if v_order.provider_id is distinct from v_provider_id then raise exception 'الطلب غير مسند إليك' using errcode='42501'; end if;
  if not exists (select 1 from public.order_status_transitions where from_status=v_order.status and to_status=p_to and actor_scope='provider') then
    raise exception 'انتقال الحالة غير مسموح من % إلى %', v_order.status, p_to using errcode='42501';
  end if;
  update public.orders set status=p_to, updated_at=pg_catalog.now() where id=p_order;
  insert into public.order_events(order_id, actor_id, from_status, to_status, note) values (p_order, v_uid, v_order.status, p_to, nullif(trim(p_note),''));
end $function$;

-- The merchant sets the cash delivery fee shown to customers. Zero means the merchant delivers free.
create or replace function public.merchant_set_delivery_fee(p_fee integer) returns integer
language plpgsql security definer set search_path to '' as $function$
declare v_pid uuid;
begin
  if (select auth.uid()) is null then raise exception 'سجل دخولك الأول' using errcode='28000'; end if;
  if p_fee is null or p_fee < 0 or p_fee > 500 then raise exception 'رسوم التوصيل من 0 إلى 500 جنيه' using errcode='22023'; end if;
  select id into v_pid from public.providers
   where user_id = (select auth.uid()) and kind='merchant' and approved and active and not is_test limit 1;
  if v_pid is null then raise exception 'حساب التاجر غير معتمد' using errcode='42501'; end if;
  update public.providers set delivery_fee_egp = p_fee where id = v_pid;
  return p_fee;
end $function$;
revoke all on function public.merchant_set_delivery_fee(integer) from public, anon;
grant execute on function public.merchant_set_delivery_fee(integer) to authenticated;
