-- A reminder with nobody to send to was being written down as sent.
--
-- The sender marks a due reminder sent when the patient has no push subscription, so the count
-- read «sent» while nothing left the building. It is not a failure either: nothing was attempted.
-- So it gets its own terminal state, recorded once, and its own counter next to the send counter.
--
-- The sender reads the first column as reminder_id, so the return column keeps that name:
-- renaming it to id silently broke every mark_sent call (undefined id, nothing updated).
--
-- The reminder text also gains the clinic/provider name. That is not medical content, and a patient
-- can have appointments in two places.

alter table public.clinic_reminders add column if not exists skipped_at timestamptz;

do $do$
declare s text;
begin
  select pg_get_function_identity_arguments(p.oid) into s from pg_proc p where p.proname='clinic_reminder_claim' limit 1;
  if s is not null then execute format('drop function public.clinic_reminder_claim(%s)', s); end if;
end $do$;

create or replace function public.clinic_reminder_claim(p_limit integer default 20)
returns table (reminder_id bigint, order_id uuid, kind text, customer_id uuid, ref text, scheduled_at timestamptz, provider_name text, endpoints jsonb)
language sql security definer set search_path to ''
as $f$
  with exhausted as (
    update public.clinic_reminders set failed_at = now()
    where sent_at is null and canceled_at is null and failed_at is null and skipped_at is null
      and attempts >= 2 and due_at <= now()
    returning 1
  ), due as (
    select r.id from public.clinic_reminders r
    join public.orders o on o.id = r.order_id
    where r.sent_at is null and r.canceled_at is null and r.failed_at is null and r.skipped_at is null
      and r.attempts < 2 and r.due_at <= now()
      and o.status in ('new','confirmed') and o.scheduled_at > now()
    order by r.due_at limit greatest(1, least(coalesce(p_limit,20),100))
    for update of r skip locked
  ), taken as (
    update public.clinic_reminders r set attempts = r.attempts + 1
    from due where r.id = due.id returning r.id, r.order_id, r.kind
  )
  select t.id, t.order_id, t.kind, o.customer_id, o.ref, o.scheduled_at,
    coalesce((select p.display_name from public.providers p where p.id = o.provider_id), '') as provider_name,
    coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
      from public.push_subscriptions s where s.user_id = o.customer_id), '[]'::jsonb)
  from taken t join public.orders o on o.id = t.order_id;
$f$;

revoke all on function public.clinic_reminder_claim(integer) from public, anon, authenticated;
grant execute on function public.clinic_reminder_claim(integer) to service_role;

create or replace function public.clinic_reminder_mark_skipped(p_id bigint)
returns void language sql security definer set search_path to ''
as $f$
  update public.clinic_reminders set skipped_at = now() where id = p_id and sent_at is null and skipped_at is null;
$f$;

revoke all on function public.clinic_reminder_mark_skipped(bigint) from public, anon, authenticated;
grant execute on function public.clinic_reminder_mark_skipped(bigint) to service_role;
