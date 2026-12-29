-- The sender must not send the same reminder twice, and must stop after two tries.
alter table public.clinic_reminders add column if not exists attempts integer not null default 0;
alter table public.clinic_reminders add column if not exists failed_at timestamptz;

-- Claims the reminders that are due right now: locks the rows so two runs cannot take the same one,
-- counts the attempt, and hands back the patient and the appointment time. Nothing else may call it.
create or replace function public.clinic_reminder_claim(p_limit integer default 20)
returns table(reminder_id bigint, order_id uuid, kind text, patient_id uuid, ref text, scheduled_at timestamptz, endpoints jsonb)
language sql
security definer
set search_path to ''
as $function$
  with due as (
    select r.id from public.clinic_reminders r
    join public.orders o on o.id = r.order_id
    where r.sent_at is null and r.canceled_at is null and r.failed_at is null
      and r.attempts < 2
      and r.due_at <= now()
      and o.status in ('new', 'confirmed')
      and o.scheduled_at > now()
    order by r.due_at
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update of r skip locked
  ), taken as (
    update public.clinic_reminders r set attempts = r.attempts + 1
    from due where r.id = due.id
    returning r.id, r.order_id, r.kind
  )
  select t.id, t.order_id, t.kind, o.customer_id, o.ref, o.scheduled_at,
         coalesce((
           select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
           from public.push_subscriptions s where s.user_id = o.customer_id
         ), '[]'::jsonb)
  from taken t join public.orders o on o.id = t.order_id;
$function$;

revoke all on function public.clinic_reminder_claim(integer) from public, anon, authenticated;
grant execute on function public.clinic_reminder_claim(integer) to service_role;
