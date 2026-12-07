-- Per-provider commission. Owner decision, relayed by main on 7 Dec:
--   «أنا هبقى اتفق معاهم» — every merchant and every service provider has his own rate,
--   agreed with the founder, and no rate moves by itself.
--
-- What this does:
--   1. providers.commission_bp: one rate per provider, basis points (100 = 1%), default 0.
--   2. Every order that has a provider and a value books that provider's own rate, whatever
--      the sector. Service orders were never charged anything before this.
--   3. A zero rate books no row at all.
--   4. The founder sets the rate himself from the operations page. Nothing in this migration
--      changes a rate that already exists: a merchant keeps exactly what he is charged today
--      (the platform store rate), and service providers keep zero, which is what they are
--      charged today.

do $do$
declare
  v_rate integer;
begin
  -- Runs once. On a re-run the column is already there and no rate is touched again.
  if exists (select 1
               from information_schema.columns
              where table_schema = 'public' and table_name = 'providers' and column_name = 'commission_bp') then
    return;
  end if;

  execute 'alter table public.providers add column commission_bp integer not null default 0';

  select coalesce(c.store_rate_bp, 100) into v_rate
    from public.platform_commission_config c where c.id = 1;

  -- Merchants carry the rate they are charged today. Service providers stay at zero.
  update public.providers set commission_bp = coalesce(v_rate, 100) where kind = 'merchant';
end $do$;

alter table public.providers drop constraint if exists providers_commission_bp_chk;
alter table public.providers
  add constraint providers_commission_bp_chk check (commission_bp >= 0 and commission_bp <= 10000);

comment on column public.providers.commission_bp is
  'عمولة وصلة على هذا المقدم بالنقاط الأساسية (100 = 1%). صفر = بدون عمولة. يحددها المؤسس لكل مقدم على حدة.';

-- The test project and production diverged on this table: the ledger status column exists on
-- production but not on test, and both writers set it. Bring the table to one shape.
alter table public.platform_commission add column if not exists status text not null default 'accrued';
alter table public.platform_commission add column if not exists settled_at timestamptz;
alter table public.platform_commission drop constraint if exists platform_commission_status_chk;
alter table public.platform_commission
  add constraint platform_commission_status_chk check (status in ('accrued', 'settled', 'reversed'));

-- A ledger row names the sector it was booked on, so a service order is never filed as a shop order.
alter table public.platform_commission drop constraint if exists platform_commission_kind_check;
alter table public.platform_commission
  add constraint platform_commission_kind_check
  check (kind in ('store', 'clinic', 'maintenance', 'car', 'nursing', 'education', 'delivery', 'food'));

create or replace function public.provider_commission_bp(p_provider uuid)
returns integer
language sql stable security definer set search_path to '' as $function$
  select coalesce((select p.commission_bp from public.providers p where p.id = p_provider), 0)
$function$;

grant execute on function public.provider_commission_bp(uuid) to authenticated;

-- The single writer of the commission ledger: the provider's own rate, every sector, booked the
-- moment the order has a provider and a value. Zero rate, no provider or no value books nothing.
create or replace function public.commission_book_order(p_order_id uuid) returns void
language plpgsql security definer set search_path to '' as $function$
declare
  o public.orders%rowtype;
  v_rate integer;
  v_base integer;
  v_amt numeric(12,2);
  v_kind text;
begin
  select * into o from public.orders where id = p_order_id;
  if not found then return; end if;
  if o.provider_id is null or o.status = 'cancelled' then return; end if;

  v_base := greatest(0, coalesce(o.price_egp, 0));
  if v_base = 0 then return; end if;

  v_rate := public.provider_commission_bp(o.provider_id);
  if v_rate <= 0 then return; end if;

  v_kind := case
              when o.sector in ('store', 'market', 'shop') then 'store'
              when o.sector = 'clinic' then 'clinic'
              when o.sector in ('maintenance', 'car', 'nursing', 'education', 'delivery', 'food') then o.sector
              else 'store'
            end;

  v_amt := round(v_base * v_rate / 10000.0, 2);

  insert into public.platform_commission
    (order_id, kind, provider_id, base_egp, rate_bp, commission_egp, status, rate_status)
  values
    (o.id, v_kind, o.provider_id, v_base, v_rate, v_amt, 'accrued', 'applied')
  on conflict (order_id) do update
     set base_egp = excluded.base_egp,
         rate_bp = excluded.rate_bp,
         commission_egp = excluded.commission_egp,
         provider_id = excluded.provider_id,
         kind = excluded.kind
   where public.platform_commission.status = 'accrued';
end $function$;

-- Books on creation, re-books when the value or the provider changes (a service order is priced
-- and assigned after it is created), and reverses when the order is cancelled.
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

  if new.status is distinct from 'cancelled'
     and (new.price_egp is distinct from old.price_egp
          or new.provider_id is distinct from old.provider_id) then
    perform public.commission_book_order(new.id);
  end if;
  return new;
end $function$;

drop trigger if exists orders_commission_ledger on public.orders;
create trigger orders_commission_ledger
  after insert or update of status, price_egp, provider_id on public.orders
  for each row execute function public.commission_sync_on_order();

-- The delivery-time accrual stays as a trigger name, but it no longer writes its own rate: one
-- ledger, one rate, one writer.
create or replace function public.accrue_platform_commission_core(
  p_order_id uuid, p_policy jsonb default null, p_delivered_at timestamptz default null
) returns numeric
language plpgsql security definer set search_path to '' as $function$
begin
  perform public.commission_book_order(p_order_id);
  return (select pc.commission_egp from public.platform_commission pc where pc.order_id = p_order_id);
end $function$;

-- The founder's one control: the rate of one provider, set by hand, never recalculated.
create or replace function public.admin_set_provider_commission(p_provider uuid, p_bp integer)
returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare
  v_role text;
  v_row public.providers%rowtype;
begin
  select p.role into v_role from public.profiles p where p.id = auth.uid();
  if v_role is distinct from 'admin' then
    raise exception 'تحديد العمولة مخصص للمؤسس فقط' using errcode = '42501';
  end if;
  if p_bp is null or p_bp < 0 or p_bp > 10000 then
    raise exception 'النسبة لازم تكون من 0 إلى 100' using errcode = '22023';
  end if;

  update public.providers set commission_bp = p_bp where id = p_provider returning * into v_row;
  if v_row.id is null then
    raise exception 'مقدم الخدمة غير موجود' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'provider_id', v_row.id,
    'display_name', v_row.display_name,
    'kind', v_row.kind,
    'commission_bp', v_row.commission_bp);
end $function$;

grant execute on function public.admin_set_provider_commission(uuid, integer) to authenticated;

-- The provider's own statement, now for every kind of provider and with the rate that was
-- actually charged, plus the net.
create or replace function public.merchant_commission_statement()
returns jsonb
language plpgsql stable security definer set search_path to '' as $function$
declare
  v_provider public.providers%rowtype;
  v_start timestamptz;
  v_end timestamptz;
  v_out jsonb;
begin
  select p.* into v_provider
    from public.providers p
   where p.user_id = auth.uid()
   order by p.created_at asc limit 1;
  if v_provider.id is null then
    raise exception 'حساب مقدم الخدمة غير معروف' using errcode = '42501';
  end if;

  v_start := date_trunc('month', (now() at time zone 'Africa/Cairo')) at time zone 'Africa/Cairo';
  v_end := (date_trunc('month', (now() at time zone 'Africa/Cairo')) + interval '1 month') at time zone 'Africa/Cairo';

  select jsonb_build_object(
           'month', to_char(v_start at time zone 'Africa/Cairo', 'YYYY-MM'),
           'rate_bp', v_provider.commission_bp,
           'provider_kind', v_provider.kind,
           'orders', count(o.id),
           'sales_egp', coalesce(sum(o.price_egp), 0),
           'commission_egp', coalesce(sum(pc.commission_egp) filter (where pc.status is distinct from 'reversed'), 0),
           'net_egp', coalesce(sum(o.price_egp), 0)
                      - coalesce(sum(pc.commission_egp) filter (where pc.status is distinct from 'reversed'), 0),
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
   where o.provider_id = v_provider.id
     and o.created_at >= v_start and o.created_at < v_end;

  return coalesce(v_out, jsonb_build_object(
    'month', to_char(v_start at time zone 'Africa/Cairo', 'YYYY-MM'),
    'rate_bp', v_provider.commission_bp,
    'provider_kind', v_provider.kind,
    'orders', 0, 'sales_egp', 0, 'commission_egp', 0, 'net_egp', 0, 'due_egp', 0,
    'rows', '[]'::jsonb));
end $function$;

grant execute on function public.merchant_commission_statement() to authenticated;
