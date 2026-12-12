-- A teacher signs up from the same /join page as a clinic and a technician (Ahmed, 12 Dec: «المدرسين برضه
-- عاوزين نروجلهم زى العيادات»). Same shape as apply_provider_clinic: a providers row that is not approved,
-- the founder approves it from the same admin screen, and nothing is bookable until then.
-- What he teaches is a free-text field on purpose: whether a teacher in شبين teaches school subjects,
-- courses or Quran is the founder's answer to give, and this shape holds either way.

create or replace function public.apply_provider_teacher(
  p_display_name text,
  p_teaches text,
  p_area text,
  p_hours jsonb
) returns text
language plpgsql
security definer
set search_path to ''
as $f$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_name text := pg_catalog.btrim(coalesce(p_display_name, ''));
  v_teaches text := pg_catalog.btrim(coalesce(p_teaches, ''));
  v_area text := pg_catalog.btrim(coalesce(p_area, ''));
  v_provider uuid;
  v_open integer := 0;
  v_day jsonb;
  v_weekday integer;
  v_closed boolean;
  v_start text;
  v_end text;
begin
  if v_uid is null then
    raise exception 'سجل دخولك الأول' using errcode = '28000';
  end if;

  select role into v_role from public.profiles where id = v_uid;
  if v_role is null then
    raise exception 'ملف الحساب غير موجود' using errcode = 'P0002';
  end if;
  if v_role <> 'customer' then
    raise exception 'طلب الانضمام متاح لحساب عميل' using errcode = '42501';
  end if;

  if pg_catalog.char_length(v_name) < 2 or pg_catalog.char_length(v_name) > 100 then
    raise exception 'الاسم مطلوب وبحد أقصى 100 حرف' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_teaches) < 2 or pg_catalog.char_length(v_teaches) > 120 then
    raise exception 'اكتب بيدرّس إيه' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_area) < 2 or pg_catalog.char_length(v_area) > 120 then
    raise exception 'منطقة التدريس مطلوبة' using errcode = '22023';
  end if;

  if p_hours is null or jsonb_typeof(p_hours) <> 'array' then
    raise exception 'مواعيد التدريس مطلوبة' using errcode = '22023';
  end if;

  for v_day in select * from jsonb_array_elements(p_hours) loop
    v_weekday := coalesce((v_day ->> 'weekday')::integer, -1);
    if v_weekday < 0 or v_weekday > 6 then
      raise exception 'اليوم غير صالح' using errcode = '22023';
    end if;
    v_closed := coalesce((v_day ->> 'closed')::boolean, false);
    if not v_closed then
      v_start := coalesce(v_day ->> 'start', '');
      v_end := coalesce(v_day ->> 'end', '');
      if v_start !~ '^[0-2][0-9]:[0-5][0-9]$' or v_end !~ '^[0-2][0-9]:[0-5][0-9]$' then
        raise exception 'المواعيد غير صالحة' using errcode = '22023';
      end if;
      if v_end <= v_start then
        raise exception 'وقت النهاية لازم يكون بعد البداية' using errcode = '22023';
      end if;
      v_open := v_open + 1;
    end if;
  end loop;

  if v_open = 0 then
    raise exception 'اختار يوم واحد على الأقل بتدرّس فيه' using errcode = '22023';
  end if;

  if exists (select 1 from public.providers where user_id = v_uid) then
    raise exception 'عندك طلب انضمام مسجل بالفعل' using errcode = '23505';
  end if;

  insert into public.providers (user_id, kind, display_name, specialty, area, approved, active, is_test)
  values (v_uid, 'teacher', v_name, v_teaches, v_area, false, true, false)
  returning id into v_provider;

  for v_day in select * from jsonb_array_elements(p_hours) loop
    if coalesce((v_day ->> 'closed')::boolean, false) then
      continue;
    end if;
    insert into public.provider_schedules (provider_id, weekday, start_time, end_time, slot_minutes, active)
    values (
      v_provider,
      (v_day ->> 'weekday')::integer,
      (v_day ->> 'start')::time,
      (v_day ->> 'end')::time,
      30,
      true
    );
  end loop;

  update public.profiles set role = 'teacher' where id = v_uid;

  return 'teacher';
end $f$;

revoke all on function public.apply_provider_teacher(text, text, text, jsonb) from public;
grant execute on function public.apply_provider_teacher(text, text, text, jsonb) to authenticated;

-- The teacher card a visitor reads: name, what he teaches, the area and the week. No price and no phone.
create or replace view public.public_teachers as
select
  p.id,
  p.display_name,
  coalesce(nullif(p.specialty, ''), '') as teaches,
  p.area,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'weekday', s.weekday,
      'start', to_char(s.start_time, 'HH24:MI'),
      'end', to_char(s.end_time, 'HH24:MI')
    ) order by s.weekday, s.start_time)
    from public.provider_schedules s
    where s.provider_id = p.id and s.active
  ), '[]'::jsonb) as hours
from public.providers p
where p.kind = 'teacher' and p.approved and p.active and not p.is_test;

grant select on public.public_teachers to anon, authenticated;

-- Education opens the moment a teacher is approved, exactly like the clinic does for a doctor. The rest of
-- the function is unchanged from 20261204220000_sector_availability_all.sql.
create or replace function public.sector_availability()
returns table(sector text, available boolean)
language sql stable security definer set search_path = '' as $$
  with live as (
    select p.id, p.kind, to_jsonb(p) as j
    from public.providers p
    where p.approved and p.active and not p.is_test
  ), covered as (
    select si.sector
    from public.service_items si
    join public.provider_service_coverage c on c.service_item_id = si.id and c.active
    join live l on l.id = c.provider_id
    where si.active and si.public_orderable
  )
  select 'food', exists (
    select 1 from public.products pr join live l on l.id = pr.merchant_id
    where pr.active and pr.category = 'food')
  union all
  select 'market', exists (
    select 1 from public.products pr join live l on l.id = pr.merchant_id
    where pr.active and pr.category = 'market')
  union all
  select 'shop', exists (
    select 1 from public.products pr join live l on l.id = pr.merchant_id
    where pr.active and pr.category = 'market')
  union all
  select 'delivery', exists (select 1 from live where kind = 'courier')
  union all
  select 'clinic', exists (select 1 from live where kind = 'doctor')
  union all
  select 'nursing', exists (
    select 1 from public.service_items si
    join public.provider_service_coverage c on c.service_item_id = si.id and c.active
    join live l on l.id = c.provider_id
    where si.sector = 'nursing' and si.active
      and coalesce((to_jsonb(si) ->> 'nursing_intake_open')::boolean, false)
      and coalesce((l.j ->> 'nursing_credential_verified')::boolean, false))
  union all
  select 'maintenance', exists (select 1 from covered where sector = 'maintenance')
  union all
  select 'car', exists (select 1 from covered where sector = 'car')
  union all
  select 'education', (
    exists (select 1 from live where kind = 'teacher')
    or exists (select 1 from public.courses c join live l on l.id = c.teacher_id where c.active)
    or exists (select 1 from public.tutor_sessions s join live l on l.id = s.teacher_id where s.status = 'open'));
$$;
revoke all on function public.sector_availability() from public;
grant execute on function public.sector_availability() to anon, authenticated;
