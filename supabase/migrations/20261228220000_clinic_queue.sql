-- The live queue a patient actually feels: «إنت ٣ · فاضل ٢ قبلك» on the day of the visit.
-- Position counts today's visits at the same doctor that are still waiting or in progress, in time order.
-- A visit the doctor has finished stops counting, so everyone behind it moves up by one.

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
    select o.id, o.scheduled_at, o.status
    from public.orders o
    join me on o.provider_id = me.provider_id
    where o.sector = 'clinic'
      and o.scheduled_at is not null
      and o.status <> 'cancelled'
      and (o.scheduled_at at time zone 'Africa/Cairo')::date
          = (me.scheduled_at at time zone 'Africa/Cairo')::date
  )
  select
    (select count(*) from today t
      where t.status in ('new', 'confirmed', 'in_progress')
        and t.scheduled_at <= (select scheduled_at from me))::int as queue_position,
    (select count(*) from today t
      where t.status in ('new', 'confirmed', 'in_progress')
        and t.scheduled_at < (select scheduled_at from me))::int as ahead_count,
    (select count(*) from today t
      where t.status in ('new', 'confirmed', 'in_progress'))::int as total_count;
$function$;

revoke all on function public.clinic_queue(uuid) from public;
grant execute on function public.clinic_queue(uuid) to authenticated;
