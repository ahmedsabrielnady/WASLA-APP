-- The secretary who runs the queue. Not a doctor account: she sees today's queue and moves it,
-- and nothing medical — no prescription, no file, no complaint, no phone number.

create table if not exists public.clinic_staff (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers(id) on delete cascade,
  user_id uuid not null,
  name text,
  role text not null default 'secretary',
  active boolean not null default true,
  invited_by uuid,
  created_at timestamptz not null default now(),
  unique (provider_id, user_id)
);

alter table public.clinic_staff enable row level security;
revoke all on public.clinic_staff from anon, authenticated;

create table if not exists public.clinic_staff_invites (
  code text primary key,
  provider_id uuid not null references public.providers(id) on delete cascade,
  name text,
  phone text,
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz,
  used_by uuid
);

alter table public.clinic_staff_invites enable row level security;
revoke all on public.clinic_staff_invites from anon, authenticated;

-- The doctor hands out a six-digit code; the secretary signs in with her own phone and types it.
create or replace function public.clinic_staff_invite(p_name text, p_phone text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_provider uuid;
  v_code text;
begin
  select p.id into v_provider from public.providers p
  where p.user_id = v_uid and p.kind = 'doctor' and p.active
  order by p.created_at limit 1;

  if v_provider is null then
    raise exception 'الحساب ده مش حساب دكتور' using errcode = '42501';
  end if;

  v_code := lpad((floor(random() * 900000) + 100000)::int::text, 6, '0');

  insert into public.clinic_staff_invites (code, provider_id, name, phone, created_by)
  values (v_code, v_provider, nullif(pg_catalog.btrim(coalesce(p_name, '')), ''), nullif(pg_catalog.btrim(coalesce(p_phone, '')), ''), v_uid);

  return v_code;
end;
$function$;

revoke all on function public.clinic_staff_invite(text, text) from public;
grant execute on function public.clinic_staff_invite(text, text) to authenticated;

create or replace function public.clinic_staff_join(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_row public.clinic_staff_invites%rowtype;
begin
  if v_uid is null then
    raise exception 'سجل دخولك الأول' using errcode = '28000';
  end if;

  select * into v_row from public.clinic_staff_invites
  where code = pg_catalog.btrim(coalesce(p_code, '')) and used_at is null and expires_at > now();

  if not found then
    raise exception 'الكود غلط أو انتهى' using errcode = '22023';
  end if;

  insert into public.clinic_staff (provider_id, user_id, name, invited_by)
  values (v_row.provider_id, v_uid, v_row.name, v_row.created_by)
  on conflict (provider_id, user_id) do update set active = true;

  update public.clinic_staff_invites set used_at = now(), used_by = v_uid where code = v_row.code;

  return v_row.provider_id;
end;
$function$;

revoke all on function public.clinic_staff_join(text) from public;
grant execute on function public.clinic_staff_join(text) to authenticated;

-- Which clinic does this caller work at, as an active secretary?
create or replace function public.clinic_staff_of(p_uid uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select s.provider_id from public.clinic_staff s
  where s.user_id = p_uid and s.active
  order by s.created_at limit 1;
$function$;

-- Today's queue as the secretary sees it: a name, a time, a state. No phone, no complaint, no file.
create or replace function public.clinic_staff_queue()
returns table (
  order_id uuid, ref text, scheduled_at timestamptz, status text,
  priority_newborn boolean, patient_name text, queue_position integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  with me as (select public.clinic_staff_of(auth.uid()) as provider_id),
  today as (
    select o.id, o.ref, o.scheduled_at, o.status, coalesce(o.priority_newborn, false) as pr,
           coalesce(nullif(pg_catalog.btrim(pr.full_name), ''), 'مريض') as patient_name
    from public.orders o
    join me on o.provider_id = me.provider_id
    left join public.profiles pr on pr.id = o.customer_id
    where o.sector = 'clinic'
      and o.scheduled_at is not null
      and o.status <> 'cancelled'
      and (o.scheduled_at at time zone 'Africa/Cairo')::date
          = (now() at time zone 'Africa/Cairo')::date
  )
  select t.id, t.ref, t.scheduled_at, t.status, t.pr, t.patient_name,
         row_number() over (order by t.pr desc, t.scheduled_at asc, t.id)::int
  from today t
  where t.status in ('new', 'confirmed', 'in_progress', 'done')
  order by (t.status = 'done'), t.pr desc, t.scheduled_at asc;
$function$;

revoke all on function public.clinic_staff_queue() from public;
grant execute on function public.clinic_staff_queue() to authenticated;

create or replace function public.clinic_staff_set_status(p_order uuid, p_to text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_provider uuid := public.clinic_staff_of(auth.uid());
  v_status text;
begin
  if v_provider is null then
    raise exception 'الحساب ده مش سكرتيرة عيادة' using errcode = '42501';
  end if;

  select o.status into v_status from public.orders o
  where o.id = p_order and o.provider_id = v_provider and o.sector = 'clinic';

  if v_status is null then
    raise exception 'الزيارة مش موجودة' using errcode = '22023';
  end if;

  if p_to not in ('confirmed', 'in_progress', 'done') then
    raise exception 'الحالة غير صالحة' using errcode = '22023';
  end if;

  if p_to = 'done' and v_status = 'in_progress' then
    begin
      perform public.doctor_record_visit_outcome(p_order, null, null, true);
    exception when others then null;
    end;
  end if;

  update public.orders set status = p_to, updated_at = now() where id = p_order;
  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (p_order, auth.uid(), v_status, p_to, 'تم تحديث الطابور من سكرتيرة العيادة');
end;
$function$;

revoke all on function public.clinic_staff_set_status(uuid, text) from public;
grant execute on function public.clinic_staff_set_status(uuid, text) to authenticated;

create or replace function public.clinic_staff_clear_priority(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare v_provider uuid := public.clinic_staff_of(auth.uid());
begin
  if v_provider is null then
    raise exception 'الحساب ده مش سكرتيرة عيادة' using errcode = '42501';
  end if;
  update public.orders set priority_newborn = false
  where id = p_order and provider_id = v_provider and sector = 'clinic';
end;
$function$;

revoke all on function public.clinic_staff_clear_priority(uuid) from public;
grant execute on function public.clinic_staff_clear_priority(uuid) to authenticated;

-- What the app needs to open the right screen for this account.
create or replace function public.clinic_staff_me()
returns table (provider_id uuid, clinic_name text, doctor_name text, staff_name text)
language sql
stable
security definer
set search_path = ''
as $function$
  select p.id, c.name, p.display_name, s.name
  from public.clinic_staff s
  join public.providers p on p.id = s.provider_id
  left join public.clinics c on c.id = p.clinic_id
  where s.user_id = auth.uid() and s.active
  order by s.created_at
  limit 1;
$function$;

revoke all on function public.clinic_staff_me() from public;
grant execute on function public.clinic_staff_me() to authenticated;
