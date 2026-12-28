-- A newborn skips the wait: under-forty-days visits go to the front of the day's queue.
-- Real in Egyptian paediatric clinics, where a newborn should not sit among sick children.

alter table public.orders add column if not exists priority_newborn boolean not null default false;

comment on column public.orders.priority_newborn is
  'Visit for a baby under 40 days: sorts ahead of booked visits in the day queue.';

create or replace function public.clinic_set_newborn(p_order uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_customer uuid;
  v_provider uuid;
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'سجل دخولك الأول' using errcode = '28000';
  end if;

  select o.customer_id, o.provider_id into v_customer, v_provider
  from public.orders o
  where o.id = p_order and o.sector = 'clinic';

  if v_customer is null then
    raise exception 'الحجز مش موجود' using errcode = '22023';
  end if;

  select p.user_id into v_owner from public.providers p where p.id = v_provider;

  if not (
    v_uid = v_customer
    or v_uid = v_owner
    or exists (select 1 from public.profiles where id = v_uid and role in ('staff', 'admin'))
  ) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;

  update public.orders set priority_newborn = coalesce(p_on, false) where id = p_order;
end;
$function$;

revoke all on function public.clinic_set_newborn(uuid, boolean) from public;
grant execute on function public.clinic_set_newborn(uuid, boolean) to authenticated;

create or replace function public.clinic_queue(p_order uuid)
returns table(queue_position integer, ahead_count integer, total_count integer)
language sql
stable
security definer
set search_path = ''
as $function$
  with me as (
    select o.id, o.provider_id, o.scheduled_at
    from public.orders o
    where o.id = p_order
      and o.customer_id = auth.uid()
      and o.sector = 'clinic'
      and o.scheduled_at is not null
  ),
  today as (
    select o.id, o.scheduled_at, o.status, coalesce(o.priority_newborn, false) as pr
    from public.orders o
    join me on o.provider_id = me.provider_id
    where o.sector = 'clinic'
      and o.scheduled_at is not null
      and o.status <> 'cancelled'
      and (o.scheduled_at at time zone 'Africa/Cairo')::date
          = (me.scheduled_at at time zone 'Africa/Cairo')::date
  ),
  ranked as (
    select t.id, row_number() over (order by t.pr desc, t.scheduled_at asc, t.id asc) as rn
    from today t
    where t.status in ('new', 'confirmed', 'in_progress')
  )
  select
    coalesce((select r.rn from ranked r where r.id = p_order), 0)::int as queue_position,
    coalesce((select r.rn - 1 from ranked r where r.id = p_order), 0)::int as ahead_count,
    (select count(*) from ranked)::int as total_count;
$function$;

revoke all on function public.clinic_queue(uuid) from public;
grant execute on function public.clinic_queue(uuid) to authenticated;

update public.providers set clinic_fee_egp = 200 where slug = 'raed-qamar';
