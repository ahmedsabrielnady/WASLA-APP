-- Commission: 2% flat on every store category, for three months from the merchant's
-- approval date, charged (not waived), and 2% continuing afterwards with status
-- pending_review until the owner sets the next rate.
--
-- Owner decision (relayed by the main agent, Telegram 48183129 and 46804276):
--   * 2% for the first three months counted from the merchant approval date.
--   * the rate after that is agreed separately; nothing is scheduled automatically.
--   * no category rate survives: the 5% household rate is dead.
--   * clinic fee stays 0, food is 2% like everything else.

alter table public.providers add column if not exists approved_at timestamptz;

-- Existing approved merchants: their approval happened at or before now. created_at is
-- the earliest defensible stamp, so no merchant gets a window longer than it earned.
update public.providers
   set approved_at = created_at
 where approved is true and approved_at is null;

create or replace function public.providers_stamp_approved_at() returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if new.approved is true and coalesce(old.approved, false) is false and new.approved_at is null then
    new.approved_at := now();
  end if;
  return new;
end $function$;

drop trigger if exists providers_stamp_approved_at on public.providers;
create trigger providers_stamp_approved_at
  before update of approved on public.providers
  for each row execute function public.providers_stamp_approved_at();

create or replace function public.platform_commission_policy() returns jsonb
language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'store_rate_bp', c.store_rate_bp,
    'grocery_rate_bp', c.grocery_rate_bp,
    'household_rate_bp', c.household_rate_bp,
    'food_rate_bp', c.food_rate_bp,
    'food_rate_temporary', c.food_rate_temporary,
    'clinic_fee_egp', c.clinic_fee_egp,
    'waiver_months', c.waiver_months,
    'waiver_boundary', 'three months from merchant approval, same wall-clock time three months later, end exclusive, Cairo local time',
    'captured_at', now())
  from public.platform_commission_config c where c.id = 1
$function$;

create or replace function public.accrue_platform_commission_core(
  p_order_id uuid, p_policy jsonb default null, p_delivered_at timestamptz default null
) returns numeric
language plpgsql security definer set search_path to '' as $function$
declare
  o public.orders%rowtype;
  v_policy jsonb;
  v_rate integer;
  v_base integer;
  v_amt numeric(12,2);
  v_delivered timestamptz;
  v_approved timestamptz;
  v_window_end timestamptz;
  v_in_window boolean := false;
  v_status text := 'applied';
  v_note text;
begin
  select * into o from public.orders where id = p_order_id;
  if not found or o.status is distinct from 'done' then return null; end if;
  if exists (select 1 from public.platform_commission where order_id = p_order_id) then
    return (select commission_egp from public.platform_commission where order_id = p_order_id);
  end if;

  v_delivered := coalesce(p_delivered_at, public.platform_commission_delivered_at(p_order_id), now());
  v_policy := coalesce(p_policy, public.platform_commission_policy());

  if o.sector = 'store' then
    select coalesce(p.approved_at, p.created_at) into v_approved
      from public.providers p where p.id = o.provider_id;
    if v_approved is null then v_approved := v_delivered; end if;

    -- Half-open window [approval, approval + waiver_months), end exclusive, Cairo local
    -- time so the boundary does not drift with the session timezone.
    v_window_end := ((v_approved at time zone 'Africa/Cairo')
                     + make_interval(months => coalesce((v_policy->>'waiver_months')::int, 3)))
                    at time zone 'Africa/Cairo';
    v_in_window := v_delivered < v_window_end;

    v_base := coalesce(o.price_egp, 0);
    if v_base <= 0 then return null; end if;

    -- One rate for every category. No category switch, and no automatic change after
    -- the window: the owner has not agreed any other rate.
    v_rate := coalesce((v_policy->>'store_rate_bp')::int, 200);

    if v_in_window then
      v_status := 'applied';
      v_note := 'first three months from merchant approval: 2% charged';
    else
      v_status := 'pending_review';
      v_note := 'three-month approval window ended; 2% continues until the owner sets the next rate';
    end if;

    v_amt := round(v_base * v_rate / 10000.0, 2);

    insert into public.platform_commission
      (order_id, kind, provider_id, base_egp, rate_bp, commission_egp, waived, waiver_note, rate_status)
    values
      (o.id, 'store', o.provider_id, v_base, v_rate, v_amt, false, v_note, v_status)
    on conflict (order_id) do nothing;
    return v_amt;
  end if;

  if o.sector = 'clinic' then
    v_amt := coalesce((v_policy->>'clinic_fee_egp')::numeric(12,2), 0);
    insert into public.platform_commission
      (order_id, kind, provider_id, base_egp, rate_bp, commission_egp, rate_status, waiver_note)
    values
      (o.id, 'clinic', o.provider_id, coalesce(o.price_egp, 0), null, v_amt,
       case when v_amt = 0 then 'zero_policy' else 'applied' end,
       case when v_amt = 0 then 'clinic fee stays zero by owner decision' else null end)
    on conflict (order_id) do nothing;
    return v_amt;
  end if;

  return null;
end $function$;

-- One rate, three months, nothing category-specific left in the row.
update public.platform_commission_config
   set store_rate_bp = 200,
       grocery_rate_bp = 200,
       household_rate_bp = 200,
       food_rate_bp = 200,
       food_rate_temporary = false,
       clinic_fee_egp = 0,
       waiver_months = 3,
       updated_at = now()
 where id = 1;

-- A charged row states its rate. The old table forbade a rate on a pending_review row,
-- because pending_review used to mean "not charged yet". It now means "2% is charged and
-- the next rate is still open", so the constraint follows the new meaning.
alter table public.platform_commission drop constraint if exists platform_commission_pending_no_rate;
alter table public.platform_commission add constraint platform_commission_charged_has_rate
  check (kind <> 'store' or rate_status not in ('applied','pending_review') or rate_bp is not null);
