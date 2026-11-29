-- wasla-test ONLY. Draft. Loyalty ledger: points/cashback accrual only. No payouts, no real money flow.
-- Earn only when the provider marked the order done AND the customer confirmed receipt.
create table if not exists public.loyalty_config (
  id int primary key default 1 check (id = 1),
  points_per_100egp int not null default 5 check (points_per_100egp between 0 and 100),
  cashback_bp int not null default 100 check (cashback_bp between 0 and 1000),
  silver_points int not null default 500,
  gold_points int not null default 2000,
  updated_at timestamptz not null default now()
);
insert into public.loyalty_config(id) values (1) on conflict (id) do nothing;
alter table public.loyalty_config enable row level security;
revoke all on public.loyalty_config from public, anon, authenticated;

create table if not exists public.order_confirmations (
  order_id uuid primary key references public.orders(id) on delete cascade,
  customer_id uuid not null,
  customer_confirmed_at timestamptz not null default now()
);
alter table public.order_confirmations enable row level security;
revoke all on public.order_confirmations from public, anon, authenticated;

create table if not exists public.loyalty_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  customer_id uuid not null,
  provider_id uuid,
  base_egp int not null check (base_egp >= 0),
  points int not null check (points >= 0),
  cashback_egp int not null default 0 check (cashback_egp >= 0),
  created_at timestamptz not null default now()
);
create index if not exists loyalty_events_customer_idx on public.loyalty_events (customer_id);
alter table public.loyalty_events enable row level security;
revoke all on public.loyalty_events from public, anon, authenticated;

create or replace function public.confirm_order_receipt(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); o public.orders%rowtype; c public.loyalty_config%rowtype; v_pts int; v_cb int;
begin
  if v_uid is null then raise exception 'سجل الدخول الأول' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order_id and customer_id = v_uid;
  if not found then raise exception 'الطلب مش موجود' using errcode = 'P0002'; end if;
  if o.status is distinct from 'done' then raise exception 'الطلب لسه ما اتأكدش من مقدم الخدمة' using errcode = 'P0001'; end if;
  insert into public.order_confirmations(order_id, customer_id) values (o.id, v_uid) on conflict (order_id) do nothing;
  select * into c from public.loyalty_config where id = 1;
  v_pts := (coalesce(o.price_egp,0) * c.points_per_100egp) / 100;
  v_cb := (coalesce(o.price_egp,0) * c.cashback_bp) / 10000;
  insert into public.loyalty_events(order_id, customer_id, provider_id, base_egp, points, cashback_egp)
  values (o.id, v_uid, o.provider_id, coalesce(o.price_egp,0), v_pts, v_cb) on conflict (order_id) do nothing;
  return jsonb_build_object('points', v_pts, 'cashback_egp', v_cb);
end $$;
revoke all on function public.confirm_order_receipt(uuid) from public, anon;
grant execute on function public.confirm_order_receipt(uuid) to authenticated;

create or replace function public.my_loyalty() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c public.loyalty_config%rowtype; v_pts bigint; v_cb bigint; v_n int; v_tier text;
begin
  if v_uid is null then return null; end if;
  select * into c from public.loyalty_config where id = 1;
  select coalesce(sum(points),0), coalesce(sum(cashback_egp),0), count(*) into v_pts, v_cb, v_n from public.loyalty_events where customer_id = v_uid;
  v_tier := case when v_pts >= c.gold_points then 'gold' when v_pts >= c.silver_points then 'silver' else 'basic' end;
  return jsonb_build_object('points', v_pts, 'cashback_egp', v_cb, 'confirmed_orders', v_n, 'tier', v_tier, 'next_tier_points', case when v_tier = 'basic' then c.silver_points when v_tier = 'silver' then c.gold_points else null end);
end $$;
revoke all on function public.my_loyalty() from public, anon;
grant execute on function public.my_loyalty() to authenticated;

create or replace function public.my_confirmed_order_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select order_id from public.order_confirmations where customer_id = (select auth.uid()) $$;
revoke all on function public.my_confirmed_order_ids() from public, anon;
grant execute on function public.my_confirmed_order_ids() to authenticated;

create or replace function public.staff_provider_trust() returns table(out_provider_id uuid, out_confirmed_orders int, out_tier text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_staff(), false) then raise exception 'غير مصرح' using errcode = '42501'; end if;
  return query select e.provider_id, count(*)::int, case when count(*) >= 50 then 'trusted' when count(*) >= 10 then 'established' else 'new' end
  from public.loyalty_events e where e.provider_id is not null group by e.provider_id order by 2 desc;
end $$;
revoke all on function public.staff_provider_trust() from public, anon;
grant execute on function public.staff_provider_trust() to authenticated;
