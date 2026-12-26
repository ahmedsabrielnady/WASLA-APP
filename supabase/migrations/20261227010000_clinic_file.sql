-- A patient's file belongs to the clinic, not to one doctor.
--
-- Until now a doctor could open a patient file only for patients he had seen himself, so a patient who
-- came back to the same clinic and saw a colleague looked like a new patient. A clinic is now a row of
-- its own, doctors carry clinic_id, and the file is read through one function that spans every doctor in
-- that clinic.
--
-- What this does NOT change:
--   * the visit intake (complaint and images) stays readable by the booked doctor only, as the consent the
--     patient gave at booking says, and it keeps its 30-day retention;
--   * doctor_open_patient_file keeps working unchanged for any doctor without a clinic;
--   * no backfill: nobody is grouped into a clinic automatically. A doctor without clinic_id keeps exactly
--     today's behaviour.
create table if not exists public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  area text,
  owner_user_id uuid,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.clinics enable row level security;
revoke all on public.clinics from public, anon, authenticated;

alter table public.providers add column if not exists clinic_id uuid references public.clinics(id);
create index if not exists providers_clinic_idx on public.providers(clinic_id);

-- The clinic of the signed-in doctor, or null when he belongs to none.
create or replace function public.my_clinic() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.clinic_id
  from public.providers p
  where p.user_id = (select auth.uid()) and p.kind = 'doctor' and p.approved and p.active
  order by p.created_at
  limit 1
$$;
revoke all on function public.my_clinic() from public, anon;
grant execute on function public.my_clinic() to authenticated;

-- One patient's file inside one clinic: every visit at that clinic (any doctor), every note written there,
-- and who wrote it. The caller must be an approved doctor of that clinic, and the patient must have at
-- least one non-cancelled clinic visit there. Every open is audited, same as the doctor-only file.
create or replace function public.clinic_patient_file(p_clinic uuid, p_patient uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_doc uuid;
  v_visits jsonb;
  v_notes jsonb;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;

  select p.id into v_doc
  from public.providers p
  where p.user_id = v_uid and p.kind = 'doctor' and p.approved and p.active and p.clinic_id = p_clinic
  limit 1;
  if v_doc is null then raise exception 'مش من حقك تفتح ملفات العيادة دي' using errcode = '42501'; end if;

  if not exists (
    select 1 from public.orders o
    join public.providers p on p.id = o.provider_id
    where o.customer_id = p_patient and o.sector = 'clinic' and o.status <> 'cancelled'
      and p.clinic_id = p_clinic
  ) then
    raise exception 'المريض ده مش من مرضى العيادة' using errcode = '42501';
  end if;

  insert into public.emr_access_log(actor_id, patient_id, kind)
  values (v_uid, p_patient, 'doctor_open_file');

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', o.id, 'ref', o.ref, 'status', o.status, 'scheduled_at', o.scheduled_at,
           'created_at', o.created_at, 'doctor', p.display_name, 'doctor_id', p.id
         ) order by o.created_at desc), '[]'::jsonb)
    into v_visits
  from public.orders o
  join public.providers p on p.id = o.provider_id
  where o.customer_id = p_patient and o.sector = 'clinic' and p.clinic_id = p_clinic;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', n.id, 'order_id', n.order_id, 'note', n.note, 'created_at', n.created_at,
           'doctor', p.display_name
         ) order by n.created_at desc), '[]'::jsonb)
    into v_notes
  from public.medical_notes n
  join public.providers p on p.id = n.doctor_id
  where n.patient_id = p_patient and p.clinic_id = p_clinic;

  return jsonb_build_object('clinic', p_clinic, 'patient', p_patient, 'visits', v_visits, 'notes', v_notes);
end $$;
revoke all on function public.clinic_patient_file(uuid, uuid) from public, anon;
grant execute on function public.clinic_patient_file(uuid, uuid) to authenticated;

-- The clinic's own numbers: visits, distinct patients, this month, and what is still ahead.
create or replace function public.clinic_case_stats(p_clinic uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_ok boolean;
  v_visits bigint;
  v_patients bigint;
  v_month bigint;
  v_upcoming bigint;
  v_doctors bigint;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select exists (
    select 1 from public.providers p
    where p.user_id = v_uid and p.kind = 'doctor' and p.approved and p.active and p.clinic_id = p_clinic
  ) into v_ok;
  if not v_ok then raise exception 'مش من حقك تشوف أرقام العيادة دي' using errcode = '42501'; end if;

  select count(*), count(distinct o.customer_id) into v_visits, v_patients
  from public.orders o join public.providers p on p.id = o.provider_id
  where p.clinic_id = p_clinic and o.sector = 'clinic' and o.status <> 'cancelled';

  select count(*) into v_month
  from public.orders o join public.providers p on p.id = o.provider_id
  where p.clinic_id = p_clinic and o.sector = 'clinic' and o.status <> 'cancelled'
    and o.created_at >= date_trunc('month', pg_catalog.now());

  select count(*) into v_upcoming
  from public.orders o join public.providers p on p.id = o.provider_id
  where p.clinic_id = p_clinic and o.sector = 'clinic' and o.status in ('new','confirmed')
    and o.scheduled_at >= pg_catalog.now();

  select count(*) into v_doctors from public.providers p where p.clinic_id = p_clinic and p.kind = 'doctor' and p.active;

  return jsonb_build_object(
    'visits', v_visits, 'patients', v_patients, 'month_visits', v_month,
    'upcoming', v_upcoming, 'doctors', v_doctors
  );
end $$;
revoke all on function public.clinic_case_stats(uuid) from public, anon;
grant execute on function public.clinic_case_stats(uuid) to authenticated;
