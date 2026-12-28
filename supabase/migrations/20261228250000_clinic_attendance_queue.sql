-- The real queue in a clinic is a queue of people standing there, not of bookings.
-- A visit gets an arrival time; the queue is the arrived people, newborn first, then by arrival.
-- A patient with no account can stand in it too: the name and an optional phone, nothing medical.

alter table public.orders alter column customer_id drop not null;
alter table public.orders add column if not exists arrived_at timestamptz;
alter table public.orders add column if not exists walkin_name text;
alter table public.orders add column if not exists walkin_phone text;

do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_patient_identity_check') then
    alter table public.orders add constraint orders_patient_identity_check
      check (customer_id is not null or walkin_name is not null);
  end if;
end $do$;

create index if not exists orders_clinic_arrived_idx
  on public.orders (provider_id, arrived_at) where sector = 'clinic';

-- One read for the secretary: the people standing now, and the people expected but not here yet.
drop function if exists public.clinic_staff_queue();
create or replace function public.clinic_staff_queue()
returns table (
  order_id uuid, ref text, scheduled_at timestamptz, arrived_at timestamptz,
  status text, priority_newborn boolean, patient_name text, phone text,
  is_walkin boolean, section text, queue_position integer, waited_minutes integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  with me as (select public.clinic_staff_of(auth.uid()) as provider_id),
  today as (
    select o.id, o.ref, o.scheduled_at, o.arrived_at, o.status,
           coalesce(o.priority_newborn, false) as pr,
           (o.customer_id is null) as walkin,
           coalesce(
             nullif(pg_catalog.btrim(o.walkin_name), ''),
             nullif(pg_catalog.btrim(pr.full_name), ''),
             'مريض'
           ) as patient_name,
           case when o.customer_id is null then o.walkin_phone else null end as phone
    from public.orders o
    join me on o.provider_id = me.provider_id
    left join public.profiles pr on pr.id = o.customer_id
    where o.sector = 'clinic'
      and o.status <> 'cancelled'
      and (coalesce(o.arrived_at, o.scheduled_at, o.created_at) at time zone 'Africa/Cairo')::date
          = (now() at time zone 'Africa/Cairo')::date
  ),
  waiting as (
    select t.id,
           row_number() over (order by t.pr desc, t.arrived_at asc, t.id asc) as pos
    from today t
    where t.arrived_at is not null and t.status <> 'done'
  )
  select t.id, t.ref, t.scheduled_at, t.arrived_at, t.status, t.pr, t.patient_name, t.phone,
         t.walkin,
         case when t.status = 'done' then 'done'
              when t.arrived_at is not null then 'waiting'
              else 'expected' end,
         w.pos::int,
         case when t.arrived_at is not null and t.status <> 'done'
              then greatest(0, floor(extract(epoch from (now() - t.arrived_at)) / 60))::int end
  from today t
  left join waiting w on w.id = t.id
  order by (t.status = 'done'), (t.arrived_at is null), t.pr desc,
           t.arrived_at asc nulls last, coalesce(w.pos, 2147483647), t.scheduled_at asc nulls last, t.id;
$function$;

revoke all on function public.clinic_staff_queue() from public;
grant execute on function public.clinic_staff_queue() to authenticated;

-- «وصلت» from the secretary's screen: the booking becomes a person in the room.
create or replace function public.clinic_staff_arrive(p_order uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_provider uuid := public.clinic_staff_of(auth.uid());
  v_row public.orders%rowtype;
  v_from text;
  v_at timestamptz;
begin
  if v_provider is null then
    raise exception 'الحساب ده مش سكرتيرة عيادة' using errcode = '42501';
  end if;

  select * into v_row from public.orders
  where id = p_order and provider_id = v_provider and sector = 'clinic';

  if not found then
    raise exception 'الزيارة مش موجودة' using errcode = '22023';
  end if;
  if v_row.status = 'cancelled' then
    raise exception 'الزيارة دي ملغية' using errcode = '22023';
  end if;
  if v_row.arrived_at is not null then
    return v_row.arrived_at;
  end if;

  v_from := v_row.status;

  update public.orders
  set arrived_at = now(),
      status = case when status = 'new' then 'confirmed' else status end,
      updated_at = now()
  where id = p_order
  returning arrived_at into v_at;

  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (p_order, auth.uid(), v_from, case when v_from = 'new' then 'confirmed' else v_from end, 'المريض وصل العيادة');

  return v_at;
end;
$function$;

revoke all on function public.clinic_staff_arrive(uuid) from public;
grant execute on function public.clinic_staff_arrive(uuid) to authenticated;

-- The one big button: call the arrived person at the head of the queue.
create or replace function public.clinic_staff_call_next()
returns table (order_id uuid, patient_name text, priority_newborn boolean)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_provider uuid := public.clinic_staff_of(auth.uid());
  v_id uuid;
  v_name text;
  v_pr boolean;
  v_status text;
begin
  if v_provider is null then
    raise exception 'الحساب ده مش سكرتيرة عيادة' using errcode = '42501';
  end if;

  select o.id, coalesce(nullif(pg_catalog.btrim(o.walkin_name), ''),
                       nullif(pg_catalog.btrim(pr.full_name), ''), 'مريض'),
         coalesce(o.priority_newborn, false), o.status
  into v_id, v_name, v_pr, v_status
  from public.orders o
  left join public.profiles pr on pr.id = o.customer_id
  where o.provider_id = v_provider
    and o.sector = 'clinic'
    and o.arrived_at is not null
    and o.status in ('new', 'confirmed', 'in_progress')
    and (o.arrived_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date
  order by coalesce(o.priority_newborn, false) desc, o.arrived_at asc, o.id asc
  limit 1;

  if v_id is null then
    raise exception 'مفيش حد واقف في الطابور دلوقتي' using errcode = '22023';
  end if;

  update public.orders set status = 'in_progress', updated_at = now() where id = v_id;
  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (v_id, auth.uid(), v_status, 'in_progress', 'السكرتيرة نادت المريض');

  return query select v_id, v_name, v_pr;
end;
$function$;

revoke all on function public.clinic_staff_call_next() from public;
grant execute on function public.clinic_staff_call_next() to authenticated;

-- Someone who walked in without booking. In a Shebin clinic that is most of the day.
-- No slot: he has no booking, so scheduled_at stays empty and his arrival time is the only clock.
drop function if exists public.clinic_staff_add_walkin(text, text, boolean);
create or replace function public.clinic_staff_add_walkin(
  p_name text, p_phone text default null, p_newborn boolean default false
)
returns table (order_id uuid, order_ref text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_provider uuid := public.clinic_staff_of(auth.uid());
  v_name text := nullif(pg_catalog.btrim(coalesce(p_name, '')), '');
  v_phone text := nullif(pg_catalog.btrim(coalesce(p_phone, '')), '');
  v_item public.service_items%rowtype;
  v_id uuid;
  v_ref text;
begin
  if v_provider is null then
    raise exception 'الحساب ده مش سكرتيرة عيادة' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception 'اكتب اسم المريض' using errcode = '22023';
  end if;

  select * into v_item from public.service_items
  where sector = 'clinic' and active order by id limit 1;

  insert into public.orders (
    customer_id, provider_id, sector, item_id, address, notes, price_egp,
    deposit_egp, source, scheduled_at, arrived_at, walkin_name, walkin_phone,
    priority_newborn, status
  )
  values (
    null, v_provider, 'clinic', v_item.id, 'في العيادة', null, v_item.price_egp,
    0, 'web', null, now(), v_name, v_phone,
    coalesce(p_newborn, false), 'confirmed'
  )
  returning id, ref into v_id, v_ref;

  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (v_id, auth.uid(), null, 'confirmed', 'مريض جه العيادة من غير حجز');

  return query select v_id, v_ref;
end;
$function$;

revoke all on function public.clinic_staff_add_walkin(text, text, boolean) from public;
grant execute on function public.clinic_staff_add_walkin(text, text, boolean) to authenticated;

-- The patient can say he is here from his own phone, so the secretary does not have to look for him.
create or replace function public.clinic_patient_arrive(p_order uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_row public.orders%rowtype;
  v_from text;
  v_at timestamptz;
begin
  if v_uid is null then
    raise exception 'سجل دخولك الأول' using errcode = '28000';
  end if;

  select * into v_row from public.orders
  where id = p_order and customer_id = v_uid and sector = 'clinic';

  if not found then
    raise exception 'الزيارة مش موجودة' using errcode = '22023';
  end if;
  if v_row.status in ('done', 'cancelled') then
    raise exception 'الزيارة دي خلصت' using errcode = '22023';
  end if;
  if v_row.arrived_at is not null then
    return v_row.arrived_at;
  end if;
  if v_row.scheduled_at is null
     or (v_row.scheduled_at at time zone 'Africa/Cairo')::date <> (now() at time zone 'Africa/Cairo')::date then
    raise exception 'زرار «وصلت» بيشتغل يوم الموعد بس' using errcode = '22023';
  end if;

  v_from := v_row.status;

  update public.orders
  set arrived_at = now(),
      status = case when status = 'new' then 'confirmed' else status end,
      updated_at = now()
  where id = p_order
  returning arrived_at into v_at;

  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (p_order, v_uid, v_from, case when v_from = 'new' then 'confirmed' else v_from end, 'المريض سجّل وصوله');

  return v_at;
end;
$function$;

revoke all on function public.clinic_patient_arrive(uuid) from public;
grant execute on function public.clinic_patient_arrive(uuid) to authenticated;

-- The patient's own place in the line: only people who are actually there have a place in it.
drop function if exists public.clinic_queue(uuid);
create or replace function public.clinic_queue(p_order uuid)
returns table (queue_position integer, ahead_count integer, total_count integer, arrived boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  with me as (
    select o.id, o.provider_id, o.scheduled_at, o.arrived_at
    from public.orders o
    where o.id = p_order
      and o.customer_id = auth.uid()
      and o.sector = 'clinic'
  ),
  today as (
    select o.id, o.arrived_at,
           coalesce(o.priority_newborn, false) as pr
    from public.orders o
    join me on o.provider_id = me.provider_id
    where o.sector = 'clinic'
      and o.arrived_at is not null
      and o.status in ('new', 'confirmed', 'in_progress')
      and (o.arrived_at at time zone 'Africa/Cairo')::date
          = (now() at time zone 'Africa/Cairo')::date
  ),
  ranked as (
    select t.id, row_number() over (order by t.pr desc, t.arrived_at asc, t.id asc) as rn
    from today t
  )
  select
    coalesce((select r.rn from ranked r where r.id = p_order), 0)::int as queue_position,
    coalesce((select r.rn - 1 from ranked r where r.id = p_order), 0)::int as ahead_count,
    (select count(*) from ranked)::int as total_count,
    coalesce((select me.arrived_at is not null from me), false) as arrived;
$function$;

revoke all on function public.clinic_queue(uuid) from public;
grant execute on function public.clinic_queue(uuid) to authenticated;

-- A helper for the functions above, not something a client calls: nobody may ask which clinic another
-- account works at.
revoke all on function public.clinic_staff_of(uuid) from public, anon, authenticated;

-- Internal helpers, reachable by any signed-in customer and called by no client: close them.
revoke all on function public.doctor_me() from public, anon, authenticated;
revoke all on function public.merchant_unreachable_owner_alert() from public, anon, authenticated;
revoke all on function public.owner_alert_flush() from public, anon, authenticated;
revoke all on function public.provider_apply_alert_owner() from public, anon, authenticated;
revoke all on function public.provider_purge_queued_alerts() from public, anon, authenticated;
