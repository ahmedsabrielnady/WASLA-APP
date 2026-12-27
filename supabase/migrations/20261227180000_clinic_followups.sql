-- A follow-up is the clinic's own promise, not a new booking: it holds no slot and creates no order.
-- The doctor sets a day and a short note; the clinic's doctors read it in the patient file, and the
-- patient gets one in-app notification the moment it is set (no push key, no bot token needed).
create table if not exists public.clinic_followups (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid not null references public.profiles(id),
  doctor_id uuid references public.providers(id),
  order_id uuid references public.orders(id),
  due_on date not null,
  note text check (note is null or char_length(note) <= 200),
  created_by uuid,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
alter table public.clinic_followups enable row level security;
revoke all on public.clinic_followups from public, anon, authenticated;
create index if not exists clinic_followups_clinic_idx on public.clinic_followups(clinic_id, due_on);
create index if not exists clinic_followups_patient_idx on public.clinic_followups(patient_id, due_on);

-- The patient's bell carries this kind, so the vocabulary has to allow it.
do $do$
declare v_def text; v_kinds text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check';
  v_kinds := array(select distinct m[1] from regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g') m);
  v_kinds := array(select distinct unnest(v_kinds || array['clinic_followup']) order by 1);
  if v_def is not null then
    execute 'alter table public.notifications drop constraint notifications_kind_check';
  end if;
  execute format('alter table public.notifications add constraint notifications_kind_check check (kind in (%s))',
                 (select string_agg(quote_literal(k), ',') from unnest(v_kinds) k));
end $do$;

-- Only a doctor of the clinic can set it, only for one of that clinic's patients, and only forward.
create or replace function public.clinic_followup_create(p_patient uuid, p_due date, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_doc public.providers;
  v_order uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id uuid;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;

  select p.* into v_doc
  from public.providers p
  where p.user_id = v_uid and p.kind = 'doctor' and p.approved and p.active and p.clinic_id is not null
  order by p.created_at
  limit 1;
  if v_doc.id is null then raise exception 'مش من حقك تحدد متابعة' using errcode = '42501'; end if;

  if p_due is null then raise exception 'اختار يوم المتابعة' using errcode = '22023'; end if;
  if p_due < current_date then raise exception 'المتابعة لازم تكون من النهارده أو بعده' using errcode = '22023'; end if;
  if p_due > current_date + 365 then raise exception 'المتابعة أبعد من سنة' using errcode = '22023'; end if;

  select o.id into v_order
  from public.orders o
  join public.providers p on p.id = o.provider_id
  where o.customer_id = p_patient and o.sector = 'clinic' and o.status <> 'cancelled'
    and p.clinic_id = v_doc.clinic_id
  order by o.created_at desc
  limit 1;
  if v_order is null then raise exception 'المريض ده مش من مرضى العيادة' using errcode = '42501'; end if;

  -- One live follow-up per patient per clinic: a new day replaces the one before it, so the patient never
  -- reads two different days from the same clinic.
  update public.clinic_followups
     set cancelled_at = pg_catalog.now()
   where clinic_id = v_doc.clinic_id and patient_id = p_patient and cancelled_at is null and due_on >= current_date;

  insert into public.clinic_followups (clinic_id, patient_id, doctor_id, order_id, due_on, note, created_by)
  values (v_doc.clinic_id, p_patient, v_doc.id, v_order, p_due, v_note, v_uid)
  returning id into v_id;

  -- The bell line is built by the client from these two parts: who set it, and the day as a date the
  -- client can print in Arabic. info is capped at 40 characters by notifications_info_check.
  insert into public.notifications (user_id, kind, ref_id, info)
  values (p_patient, 'clinic_followup', v_order,
          left(coalesce((select c.name from public.clinics c where c.id = v_doc.clinic_id), 'العيادة'), 24)
          || '|' || pg_catalog.to_char(p_due, 'YYYY-MM-DD'));

  return jsonb_build_object('id', v_id, 'due_on', p_due, 'note', v_note);
end $$;
revoke all on function public.clinic_followup_create(uuid, date, text) from public, anon;
grant execute on function public.clinic_followup_create(uuid, date, text) to authenticated;

-- What the clinic's doctors see in one patient's file.
create or replace function public.clinic_followups_list(p_patient uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_clinic uuid;
  v_rows jsonb;
begin
  if v_uid is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select p.clinic_id into v_clinic from public.providers p
   where p.user_id = v_uid and p.kind = 'doctor' and p.approved and p.active and p.clinic_id is not null
   order by p.created_at limit 1;
  if v_clinic is null then return '[]'::jsonb; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'due_on', f.due_on, 'note', f.note, 'doctor', d.display_name, 'created_at', f.created_at
         ) order by f.due_on), '[]'::jsonb)
    into v_rows
  from public.clinic_followups f
  left join public.providers d on d.id = f.doctor_id
  where f.clinic_id = v_clinic and f.patient_id = p_patient and f.cancelled_at is null
    and f.due_on >= current_date - 30;
  return v_rows;
end $$;
revoke all on function public.clinic_followups_list(uuid) from public, anon;
grant execute on function public.clinic_followups_list(uuid) to authenticated;

-- What the patient sees as his own upcoming follow-ups.
create or replace function public.my_followups()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_rows jsonb;
begin
  if v_uid is null then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'due_on', f.due_on, 'note', f.note, 'clinic', c.name, 'doctor', d.display_name
         ) order by f.due_on), '[]'::jsonb)
    into v_rows
  from public.clinic_followups f
  join public.clinics c on c.id = f.clinic_id
  left join public.providers d on d.id = f.doctor_id
  where f.patient_id = v_uid and f.cancelled_at is null and f.due_on >= current_date - 7;
  return v_rows;
end $$;
revoke all on function public.my_followups() from public, anon;
grant execute on function public.my_followups() to authenticated;
