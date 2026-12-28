-- روشتة الطبيب: قايمة أدوية خاصة بكل دكتور، تركيبات جاهزة، وروشتة بتتسجل على الزيارة وبتتطبع A4.
--
-- Three rules this migration keeps:
--   * the drug list is the doctor's own. No drug database, no suggestion, no dose check: the doctor
--     types it once and picks it by tap afterwards.
--   * a prescription is issued in the doctor's name and his clinic's name. The platform prints the
--     sheet; it never advises.
--   * the patient reads only his own prescriptions, and only for a visit that is his.

create table if not exists public.doctor_drugs (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  dose text check (dose is null or char_length(dose) <= 80),
  duration text check (duration is null or char_length(duration) <= 80),
  uses integer not null default 0,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create unique index if not exists doctor_drugs_name_uniq
  on public.doctor_drugs (provider_id, lower(btrim(name)));
alter table public.doctor_drugs enable row level security;
revoke all on public.doctor_drugs from public, anon, authenticated;

create table if not exists public.doctor_rx_presets (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 2 and 60),
  items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists doctor_rx_presets_label_uniq
  on public.doctor_rx_presets (provider_id, lower(btrim(label)));
alter table public.doctor_rx_presets enable row level security;
revoke all on public.doctor_rx_presets from public, anon, authenticated;

create table if not exists public.clinic_prescriptions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  provider_id uuid not null references public.providers(id) on delete cascade,
  patient_id uuid not null,
  doctor_name text not null,
  clinic_name text,
  specialty text,
  items jsonb not null,
  issued_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id)
);
create index if not exists clinic_prescriptions_patient_idx
  on public.clinic_prescriptions (patient_id, issued_at desc);
alter table public.clinic_prescriptions enable row level security;
revoke all on public.clinic_prescriptions from public, anon, authenticated;

-- The signed-in doctor, or null.
create or replace function public.doctor_me()
returns uuid
language sql stable security definer set search_path to ''
as $f$
  select p.id from public.providers p
   where p.user_id = (select auth.uid()) and p.kind = 'doctor'
   order by p.created_at limit 1
$f$;
revoke all on function public.doctor_me() from public, anon;
grant execute on function public.doctor_me() to authenticated;

-- The doctor's own list, most used first so the common drugs are at the top.
create or replace function public.doctor_drugs_list()
returns table (id uuid, name text, dose text, duration text, uses integer)
language sql stable security definer set search_path to ''
as $f$
  select d.id, d.name, d.dose, d.duration, d.uses
    from public.doctor_drugs d
   where d.provider_id = public.doctor_me()
   order by d.uses desc, d.last_used_at desc nulls last, d.name
$f$;
revoke all on function public.doctor_drugs_list() from public, anon;
grant execute on function public.doctor_drugs_list() to authenticated;

-- Add or update one drug in the doctor's list. The same name never duplicates.
create or replace function public.doctor_drug_save(p_name text, p_dose text default null, p_duration text default null)
returns uuid
language plpgsql security definer set search_path to ''
as $f$
declare v_pid uuid := public.doctor_me(); v_name text := btrim(coalesce(p_name, '')); v_id uuid;
begin
  if v_pid is null then raise exception 'الحساب ده مش حساب دكتور' using errcode = '42501'; end if;
  if char_length(v_name) < 2 then raise exception 'اكتب اسم الدوا' using errcode = '22023'; end if;
  insert into public.doctor_drugs (provider_id, name, dose, duration, uses, last_used_at)
  values (v_pid, v_name, nullif(btrim(coalesce(p_dose, '')), ''), nullif(btrim(coalesce(p_duration, '')), ''), 1, now())
  on conflict (provider_id, lower(btrim(name))) do update
     set dose = coalesce(excluded.dose, public.doctor_drugs.dose),
         duration = coalesce(excluded.duration, public.doctor_drugs.duration),
         uses = public.doctor_drugs.uses + 1,
         last_used_at = now()
  returning id into v_id;
  return v_id;
end
$f$;
revoke all on function public.doctor_drug_save(text, text, text) from public, anon;
grant execute on function public.doctor_drug_save(text, text, text) to authenticated;

create or replace function public.doctor_drug_delete(p_id uuid)
returns boolean
language plpgsql security definer set search_path to ''
as $f$
begin
  delete from public.doctor_drugs where id = p_id and provider_id = public.doctor_me();
  return found;
end
$f$;
revoke all on function public.doctor_drug_delete(uuid) from public, anon;
grant execute on function public.doctor_drug_delete(uuid) to authenticated;

-- Reusable combos: «برد أطفال» with its lines, one tap.
create or replace function public.doctor_presets_list()
returns table (id uuid, label text, items jsonb)
language sql stable security definer set search_path to ''
as $f$
  select p.id, p.label, p.items from public.doctor_rx_presets p
   where p.provider_id = public.doctor_me() order by p.label
$f$;
revoke all on function public.doctor_presets_list() from public, anon;
grant execute on function public.doctor_presets_list() to authenticated;

create or replace function public.doctor_preset_save(p_label text, p_items jsonb)
returns uuid
language plpgsql security definer set search_path to ''
as $f$
declare v_pid uuid := public.doctor_me(); v_label text := btrim(coalesce(p_label, '')); v_id uuid;
begin
  if v_pid is null then raise exception 'الحساب ده مش حساب دكتور' using errcode = '42501'; end if;
  if char_length(v_label) < 2 then raise exception 'اكتب اسم التركيبة' using errcode = '22023'; end if;
  if coalesce(jsonb_array_length(coalesce(p_items, '[]'::jsonb)), 0) = 0 then
    raise exception 'التركيبة فاضية' using errcode = '22023';
  end if;
  insert into public.doctor_rx_presets (provider_id, label, items)
  values (v_pid, v_label, p_items)
  on conflict (provider_id, lower(btrim(label))) do update set items = excluded.items
  returning id into v_id;
  return v_id;
end
$f$;
revoke all on function public.doctor_preset_save(text, jsonb) from public, anon;
grant execute on function public.doctor_preset_save(text, jsonb) to authenticated;

create or replace function public.doctor_preset_delete(p_id uuid)
returns boolean
language plpgsql security definer set search_path to ''
as $f$
begin
  delete from public.doctor_rx_presets where id = p_id and provider_id = public.doctor_me();
  return found;
end
$f$;
revoke all on function public.doctor_preset_delete(uuid) from public, anon;
grant execute on function public.doctor_preset_delete(uuid) to authenticated;

-- Issue (or replace) the prescription of one visit. Every line the doctor typed joins his own list,
-- so the next visit is one tap away.
create or replace function public.doctor_prescription_save(p_order uuid, p_items jsonb)
returns uuid
language plpgsql security definer set search_path to ''
as $f$
declare
  v_pid uuid := public.doctor_me();
  v_o public.orders%rowtype;
  v_p public.providers%rowtype;
  v_clinic text;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_line jsonb;
  v_id uuid;
begin
  if v_pid is null then raise exception 'الحساب ده مش حساب دكتور' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.provider_id is distinct from v_pid then
    raise exception 'الزيارة دي مش بتاعتك' using errcode = '42501';
  end if;
  if v_o.status = 'cancelled' then raise exception 'الزيارة ملغية' using errcode = '22023'; end if;
  if coalesce(jsonb_array_length(v_items), 0) = 0 then raise exception 'الروشتة فاضية' using errcode = '22023'; end if;
  if jsonb_array_length(v_items) > 20 then raise exception 'أقصى عدد أدوية في الروشتة 20' using errcode = '22023'; end if;

  select * into v_p from public.providers where id = v_pid;
  select c.name into v_clinic from public.clinics c where c.id = v_p.clinic_id;

  insert into public.clinic_prescriptions (order_id, provider_id, patient_id, doctor_name, clinic_name, specialty, items)
  values (p_order, v_pid, v_o.customer_id, v_p.display_name, v_clinic, nullif(v_p.specialty, ''), v_items)
  on conflict (order_id) do update
     set items = excluded.items, updated_at = now(), doctor_name = excluded.doctor_name,
         clinic_name = excluded.clinic_name, specialty = excluded.specialty
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(v_items) loop
    if char_length(btrim(coalesce(v_line->>'name', ''))) >= 2 then
      perform public.doctor_drug_save(v_line->>'name', v_line->>'dose', v_line->>'duration');
    end if;
  end loop;

  return v_id;
end
$f$;
revoke all on function public.doctor_prescription_save(uuid, jsonb) from public, anon;
grant execute on function public.doctor_prescription_save(uuid, jsonb) to authenticated;

-- One prescription, for the doctor who wrote it or the patient of that visit.
create or replace function public.prescription_get(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path to ''
as $f$
declare v_uid uuid := (select auth.uid()); v_r public.clinic_prescriptions%rowtype; v_ref text;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select * into v_r from public.clinic_prescriptions where id = p_id;
  if not found then raise exception 'الروشتة مش موجودة' using errcode = 'P0002'; end if;
  if not (
    v_r.patient_id = v_uid
    or exists (select 1 from public.providers p where p.id = v_r.provider_id and p.user_id = v_uid)
  ) then
    raise exception 'الروشتة دي مش بتاعتك' using errcode = '42501';
  end if;
  select o.ref into v_ref from public.orders o where o.id = v_r.order_id;
  return jsonb_build_object(
    'id', v_r.id, 'order_id', v_r.order_id, 'order_ref', v_ref,
    'doctor_name', v_r.doctor_name, 'clinic_name', v_r.clinic_name, 'specialty', v_r.specialty,
    'patient_name', (select pr.full_name from public.profiles pr where pr.id = v_r.patient_id),
    'items', v_r.items, 'issued_at', v_r.issued_at
  );
end
$f$;
revoke all on function public.prescription_get(uuid) from public, anon;
grant execute on function public.prescription_get(uuid) to authenticated;

-- The patient's own list, newest first.
create or replace function public.my_prescriptions()
returns table (id uuid, order_id uuid, order_ref text, doctor_name text, clinic_name text, items jsonb, issued_at timestamptz)
language sql stable security definer set search_path to ''
as $f$
  select r.id, r.order_id, o.ref, r.doctor_name, r.clinic_name, r.items, r.issued_at
    from public.clinic_prescriptions r
    left join public.orders o on o.id = r.order_id
   where r.patient_id = (select auth.uid())
   order by r.issued_at desc
$f$;
revoke all on function public.my_prescriptions() from public, anon;
grant execute on function public.my_prescriptions() to authenticated;

-- The doctor's prescriptions for one visit, so the card can say «الروشتة اتكتبت».
create or replace function public.doctor_prescription_of(p_order uuid)
returns jsonb
language sql stable security definer set search_path to ''
as $f$
  select jsonb_build_object('id', r.id, 'items', r.items, 'issued_at', r.issued_at, 'updated_at', r.updated_at)
    from public.clinic_prescriptions r
   where r.order_id = p_order and r.provider_id = public.doctor_me()
$f$;
revoke all on function public.doctor_prescription_of(uuid) from public, anon;
grant execute on function public.doctor_prescription_of(uuid) to authenticated;
