-- A patient who cannot come says so before the appointment, and the slot goes back to the clinic's day.
-- The two reminder times are written the moment the appointment is booked, so a sender only has to read
-- what is due; nothing here promises the patient a phone notification until that sender exists.

create table if not exists public.clinic_reminders (
  id bigserial primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  kind text not null check (kind in ('day_before', 'three_hours')),
  due_at timestamptz not null,
  sent_at timestamptz,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (order_id, kind)
);

alter table public.clinic_reminders enable row level security;
revoke all on public.clinic_reminders from anon, authenticated;

create index if not exists clinic_reminders_due_idx
  on public.clinic_reminders (due_at) where sent_at is null and canceled_at is null;

-- Booked, rescheduled, canceled: the reminder times follow the appointment.
create or replace function public.clinic_reminders_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.sector <> 'clinic' then
    return new;
  end if;

  if new.status in ('cancelled', 'done') then
    update public.clinic_reminders set canceled_at = now()
    where order_id = new.id and sent_at is null and canceled_at is null;
    return new;
  end if;

  if new.scheduled_at is null then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.scheduled_at is not distinct from old.scheduled_at and new.status = old.status then
    return new;
  end if;

  insert into public.clinic_reminders (order_id, kind, due_at)
  values (new.id, 'day_before', new.scheduled_at - interval '1 day')
  on conflict (order_id, kind) do update
    set due_at = excluded.due_at, canceled_at = null, sent_at = null;

  insert into public.clinic_reminders (order_id, kind, due_at)
  values (new.id, 'three_hours', new.scheduled_at - interval '3 hours')
  on conflict (order_id, kind) do update
    set due_at = excluded.due_at, canceled_at = null, sent_at = null;

  return new;
end;
$function$;

drop trigger if exists orders_clinic_reminders on public.orders;
create trigger orders_clinic_reminders
  after insert or update of scheduled_at, status on public.orders
  for each row execute function public.clinic_reminders_sync();

-- «مش هقدر أجي»: the patient gives the slot back. It is his own appointment, and only before it starts.
create or replace function public.clinic_patient_cancel_appointment(p_order uuid, p_reason text default null)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_row public.orders%rowtype;
begin
  if v_uid is null then
    raise exception 'سجل دخولك الأول' using errcode = '28000';
  end if;

  select * into v_row from public.orders
  where id = p_order and customer_id = v_uid and sector = 'clinic'
  for update;

  if not found then
    raise exception 'الزيارة مش موجودة' using errcode = '22023';
  end if;
  if v_row.status in ('cancelled', 'done') then
    raise exception 'الموعد ده مقفول خلاص' using errcode = '22023';
  end if;
  if v_row.scheduled_at is not null and v_row.scheduled_at <= now() then
    raise exception 'الموعد فات، كلّم العيادة' using errcode = '22023';
  end if;

  update public.orders
  set status = 'cancelled',
      cancelled_by = 'customer',
      notes = nullif(pg_catalog.btrim(coalesce(notes, '') || ' | ' ||
        coalesce(nullif(pg_catalog.btrim(coalesce(p_reason, '')), ''), 'المريض مش هيعرف يجي')), ''),
      updated_at = now()
  where id = p_order;

  update public.clinic_reminders set canceled_at = now()
  where order_id = p_order and sent_at is null and canceled_at is null;

  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (p_order, v_uid, v_row.status, 'cancelled', 'المريض قال مش هقدر أجي');

  -- The clinic hears it on its own board, the same way it hears every other change.
  insert into public.notifications (user_id, kind, ref_id, info)
  select p.user_id, 'order_status', p_order, 'cancelled'
  from public.providers p where p.id = v_row.provider_id;

  return v_row.scheduled_at;
end;
$function$;

revoke all on function public.clinic_patient_cancel_appointment(uuid, text) from public, anon;
grant execute on function public.clinic_patient_cancel_appointment(uuid, text) to authenticated;

-- Where a phone wants to be told. No sender yet: this table is the address book, not a promise.
create table if not exists public.push_subscriptions (
  id bigserial primary key,
  user_id uuid not null,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  failed_at timestamptz,
  unique (endpoint)
);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if coalesce(pg_catalog.length(p_endpoint), 0) < 12 then
    raise exception 'الاشتراك غير صالح' using errcode = '22023';
  end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, failed_at = null;
end;
$function$;

create or replace function public.push_unsubscribe(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = v_uid;
end;
$function$;

revoke all on function public.push_subscribe(text, text, text) from public, anon;
revoke all on function public.push_unsubscribe(text) from public, anon;
grant execute on function public.push_subscribe(text, text, text) to authenticated;
grant execute on function public.push_unsubscribe(text) to authenticated;

-- What a sender reads: the reminders that are due and still wanted, with the phone that wants them.
create or replace function public.clinic_reminders_due()
returns table (reminder_id bigint, order_id uuid, kind text, due_at timestamptz, patient_id uuid, ref text, scheduled_at timestamptz, endpoints jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select r.id, r.order_id, r.kind, r.due_at, o.customer_id, o.ref, o.scheduled_at,
         coalesce((
           select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
           from public.push_subscriptions s
           where s.user_id = o.customer_id and s.failed_at is null
         ), '[]'::jsonb)
  from public.clinic_reminders r
  join public.orders o on o.id = r.order_id
  where r.sent_at is null
    and r.canceled_at is null
    and r.due_at <= now()
    and o.status in ('new', 'confirmed')
    and o.scheduled_at > now()
  order by r.due_at
  limit 200;
$function$;

revoke all on function public.clinic_reminders_due() from public, anon, authenticated;

create or replace function public.clinic_reminder_mark_sent(p_id bigint)
returns void
language sql
security definer
set search_path = ''
as $function$
  update public.clinic_reminders set sent_at = now() where id = p_id and sent_at is null;
$function$;

revoke all on function public.clinic_reminder_mark_sent(bigint) from public, anon, authenticated;

-- A trigger function, not something a client calls.
revoke all on function public.clinic_reminders_sync() from public, anon, authenticated;
