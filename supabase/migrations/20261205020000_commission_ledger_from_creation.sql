-- Commission ledger: 1% of the goods value, booked the moment the order is created and
-- reversed when the order is cancelled. Owner decision relayed by main on Dec 4: 1% from
-- the first order, no waiver window, every store category the same.
--
-- Nothing is collected here. This is the record the merchant statement reads: one row per
-- order with the order value, the rate, the commission and a status (accrued / settled /
-- reversed). The old delivery-time accrual stays in place and finds the row already there.

update public.platform_commission_config
   set store_rate_bp = 100,
       grocery_rate_bp = 100,
       household_rate_bp = 100,
       food_rate_bp = 100,
       waiver_months = 0,
       updated_at = now()
 where id = 1;

alter table public.platform_commission add column if not exists status text not null default 'accrued';
alter table public.platform_commission add column if not exists settled_at timestamptz;

alter table public.platform_commission drop constraint if exists platform_commission_status_chk;
alter table public.platform_commission
  add constraint platform_commission_status_chk check (status in ('accrued', 'settled', 'reversed'));

-- The rate the ledger uses: the store rate on the config row, 1% when it is missing.
create or replace function public.commission_rate_bp() returns integer
language sql stable security definer set search_path to '' as $function$
  select coalesce((select c.store_rate_bp from public.platform_commission_config c where c.id = 1), 100)
$function$;

-- Books one order, or refreshes the amount when the goods value changed. Never overwrites a
-- reversed row: a cancelled order keeps its reversal.
create or replace function public.commission_book_order(p_order_id uuid) returns void
language plpgsql security definer set search_path to '' as $function$
declare
  o public.orders%rowtype;
  v_rate integer;
  v_base integer;
  v_amt numeric(12,2);
begin
  select * into o from public.orders where id = p_order_id;
  if not found then return; end if;
  if o.sector is distinct from 'store' or o.provider_id is null then return; end if;

  v_base := greatest(0, coalesce(o.price_egp, 0));
  if v_base = 0 then return; end if;
  v_rate := public.commission_rate_bp();
  v_amt := round(v_base * v_rate / 10000.0, 2);

  insert into public.platform_commission
    (order_id, kind, provider_id, base_egp, rate_bp, commission_egp, status, rate_status)
  values
    (o.id, 'store', o.provider_id, v_base, v_rate, v_amt, 'accrued', 'applied')
  on conflict (order_id) do update
     set base_egp = excluded.base_egp,
         rate_bp = excluded.rate_bp,
         commission_egp = excluded.commission_egp
   where platform_commission.status = 'accrued';
end $function$;

create or replace function public.commission_sync_on_order() returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'cancelled' then
      perform public.commission_book_order(new.id);
    end if;
    return new;
  end if;

  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update public.platform_commission
       set status = 'reversed',
           commission_egp = 0,
           waiver_note = coalesce(waiver_note, 'الطلب اتلغى')
     where order_id = new.id and status = 'accrued';
    return new;
  end if;

  if new.price_egp is distinct from old.price_egp and new.status is distinct from 'cancelled' then
    perform public.commission_book_order(new.id);
  end if;
  return new;
end $function$;

drop trigger if exists orders_commission_ledger on public.orders;
create trigger orders_commission_ledger
  after insert or update of status, price_egp on public.orders
  for each row execute function public.commission_sync_on_order();

-- The merchant's own statement for the current Cairo month. Reads only his orders.
create or replace function public.merchant_commission_statement()
returns jsonb
language plpgsql stable security definer set search_path to '' as $function$
declare
  v_provider uuid;
  v_start timestamptz;
  v_end timestamptz;
  v_rate integer;
  v_out jsonb;
begin
  select p.id into v_provider
    from public.providers p
   where p.user_id = auth.uid() and p.kind = 'merchant'
   order by p.created_at asc limit 1;
  if v_provider is null then raise exception 'حساب التاجر غير معروف' using errcode = '42501'; end if;

  v_rate := public.commission_rate_bp();
  v_start := date_trunc('month', (now() at time zone 'Africa/Cairo')) at time zone 'Africa/Cairo';
  v_end := (date_trunc('month', (now() at time zone 'Africa/Cairo')) + interval '1 month') at time zone 'Africa/Cairo';

  select jsonb_build_object(
           'month', to_char(v_start at time zone 'Africa/Cairo', 'YYYY-MM'),
           'rate_bp', v_rate,
           'orders', count(o.id),
           'sales_egp', coalesce(sum(o.price_egp), 0),
           'commission_egp', coalesce(sum(pc.commission_egp) filter (where pc.status is distinct from 'reversed'), 0),
           'due_egp', coalesce(sum(o.price_egp - coalesce(pc.commission_egp, 0))
                      filter (where o.status = 'done' and pc.status is distinct from 'reversed'), 0),
           'rows', coalesce(jsonb_agg(jsonb_build_object(
                     'ref', o.ref,
                     'at', o.created_at,
                     'status', o.status,
                     'value_egp', o.price_egp,
                     'commission_egp', pc.commission_egp,
                     'commission_status', pc.status
                   ) order by o.created_at desc), '[]'::jsonb)
         ) into v_out
    from public.orders o
    left join public.platform_commission pc on pc.order_id = o.id
   where o.provider_id = v_provider
     and o.created_at >= v_start and o.created_at < v_end;

  return coalesce(v_out, jsonb_build_object('month', to_char(v_start at time zone 'Africa/Cairo', 'YYYY-MM'), 'rate_bp', v_rate, 'orders', 0, 'sales_egp', 0, 'commission_egp', 0, 'due_egp', 0, 'rows', '[]'::jsonb));
end $function$;

grant execute on function public.merchant_commission_statement() to authenticated;
grant execute on function public.commission_rate_bp() to authenticated;
