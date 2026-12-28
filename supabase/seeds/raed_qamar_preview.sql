-- Preview clinic for د. رائد قمر: idempotent seed, safe to re-run.
-- Preview-only: it is hidden from public_doctors and every public list, but bookable by direct link.
do $$
declare v_uid uuid; v_clinic uuid; v_provider uuid; v_def text; v_inner text;
begin
  select pg_get_constraintdef(oid) into v_def
  from pg_constraint
  where conname = 'provider_schedules_check' and conrelid = 'public.provider_schedules'::regclass;

  if v_def is not null and v_def not like '%00:00:00%' then
    v_inner := substring(v_def from '^CHECK \((.*)\)$');
    execute 'alter table public.provider_schedules drop constraint provider_schedules_check';
    execute 'alter table public.provider_schedules add constraint provider_schedules_check check (('
            || coalesce(v_inner, 'true') || ') or (end_time = ''00:00:00''::time))';
  end if;

  select id into v_uid from auth.users where email = 'preview.raed@wasla.test';
  if v_uid is null then
    v_uid := gen_random_uuid();
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                            email_confirmed_at, created_at, updated_at,
                            raw_app_meta_data, raw_user_meta_data)
    values (v_uid, '00000000-0000-0000-0000-000000000000','authenticated','authenticated',
            'preview.raed@wasla.test',
            extensions.crypt('RaedPreview2026!', extensions.gen_salt('bf', 10)),
            now(), now(), now(),
            '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);
  end if;

  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  select gen_random_uuid(), v_uid, v_uid::text, 'email',
         jsonb_build_object('sub', v_uid::text, 'email', 'preview.raed@wasla.test', 'email_verified', true),
         now(), now(), now()
  where not exists (select 1 from auth.identities i where i.user_id = v_uid and i.provider = 'email');

  insert into public.profiles (id, full_name, phone, role, email)
  values (v_uid, 'د. رائد قمر', '01000000073', 'doctor', 'preview.raed@wasla.test')
  on conflict (id) do update set role = 'doctor', full_name = excluded.full_name, email = excluded.email;

  select id into v_clinic from public.clinics where name = 'عيادة د. رائد قمر' limit 1;
  if v_clinic is null then
    insert into public.clinics (name, area, is_test)
    values ('عيادة د. رائد قمر','شبين القناطر',false) returning id into v_clinic;
  end if;

  select id into v_provider from public.providers where slug = 'raed-qamar' limit 1;
  if v_provider is null then
    insert into public.providers (user_id, kind, display_name, specialty, area, approved, active, is_test, clinic_id, slug, preview_only)
    values (v_uid,'doctor','د. رائد قمر','أطفال وحديثي الولادة','شبين القناطر', true, true, false, v_clinic, 'raed-qamar', true)
    returning id into v_provider;
  else
    update public.providers set user_id = v_uid, clinic_id = v_clinic, preview_only = true where id = v_provider;
  end if;

  delete from public.provider_schedules where provider_id = v_provider;
  insert into public.provider_schedules (provider_id, weekday, start_time, end_time, slot_minutes, active)
  select v_provider, d, '17:30'::time, '00:00'::time, 10, true from generate_series(0,6) d;
end $$;

select jsonb_pretty(jsonb_build_object(
  'doctor', (select to_jsonb(d) from public.doctor_page('raed-qamar') d),
  'provider', (select jsonb_build_object('id',id,'user_id',user_id,'approved',approved,'active',active,'is_test',is_test,'preview_only',preview_only,'fee',clinic_fee_egp) from public.providers where slug='raed-qamar'),
  'listed_publicly', (select count(*) from public.public_doctors where display_name = 'د. رائد قمر'),
  'schedules', (select count(*) from public.provider_schedules s join public.providers p on p.id=s.provider_id where p.slug='raed-qamar'),
  'slots_today', (select count(*) from public.clinic_available_slots((select id from public.providers where slug='raed-qamar'), '2026-12-28')),
  'slot_times', (select jsonb_agg(to_char(x.slot at time zone 'Africa/Cairo','HH24:MI') order by x.slot) from (select slot from public.clinic_available_slots((select id from public.providers where slug='raed-qamar'), '2026-12-28') limit 5) x),
  'constraint_now', (select pg_get_constraintdef(oid) from pg_constraint where conname='provider_schedules_check' and conrelid='public.provider_schedules'::regclass)
));
