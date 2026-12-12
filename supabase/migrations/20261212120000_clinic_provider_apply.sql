-- A clinic can sign up from the same /join page as a technician (Ahmed, 12 Dec: he is recruiting
-- dentists on reels, and until now a doctor had no way in at all).
-- The application is the same shape as apply_provider: a providers row that is not approved, the
-- founder still approves it from the same admin screen, and nothing is orderable or bookable until
-- then. The only addition is the clinic's week, which lands in provider_schedules so the public
-- doctor card can print it and the booking function can cut slots from it.

create or replace function public.apply_provider_clinic(
  p_display_name text,
  p_specialty text,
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
  v_spec text := pg_catalog.btrim(coalesce(p_specialty, ''));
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
  if pg_catalog.char_length(v_spec) < 2 or pg_catalog.char_length(v_spec) > 120 then
    raise exception 'تخصص العيادة مطلوب' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_area) < 2 or pg_catalog.char_length(v_area) > 120 then
    raise exception 'منطقة العيادة مطلوبة' using errcode = '22023';
  end if;

  if p_hours is null or jsonb_typeof(p_hours) <> 'array' then
    raise exception 'مواعيد العيادة مطلوبة' using errcode = '22023';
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
    raise exception 'اختار يوم واحد على الأقل العيادة فاتحة فيه' using errcode = '22023';
  end if;

  if exists (select 1 from public.providers where user_id = v_uid) then
    raise exception 'عندك طلب انضمام مسجل بالفعل' using errcode = '23505';
  end if;

  insert into public.providers (user_id, kind, display_name, specialty, area, approved, active, is_test)
  values (v_uid, 'doctor', v_name, v_spec, v_area, false, true, false)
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

  update public.profiles set role = 'doctor' where id = v_uid;

  return 'doctor';
end $f$;

revoke all on function public.apply_provider_clinic(text, text, text, jsonb) from public;
grant execute on function public.apply_provider_clinic(text, text, text, jsonb) to authenticated;
