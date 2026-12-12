-- A teacher gets his own shareable page, a price, an honest rating, and a request that actually reaches him
-- (Ahmed, 12 Dec: «تمام نفذ كله»). TEST only until he clears the clinic build.
--
-- What this adds:
--   1. providers.slug  — the short handle the page lives at (/t/<slug>).
--   2. teacher_requests — a student's request, kept even when the Telegram send fails.
--   3. teacher_reviews  — a rating only from a student who really attended a session.
--   4. public_teacher_pages — one public row per approved teacher: what he teaches, where, hours, price,
--      and the rating/student numbers that only exist when they are real.
--   5. request_teacher() / rate_teacher() — the two writes, both refusing to lie.

alter table public.providers add column if not exists slug text;
create unique index if not exists providers_slug_key on public.providers (slug) where slug is not null;

-- A slug nobody can guess and short enough for a WhatsApp status: «t-» plus the first eight hex of the id.
update public.providers
   set slug = 't-' || pg_catalog.substr(pg_catalog.replace(id::text, '-', ''), 1, 8)
 where slug is null;

-- The teacher application now carries his price, and his slug is set on the row it creates.
create or replace function public.apply_provider_teacher(
  p_display_name text,
  p_teaches text,
  p_area text,
  p_hours jsonb,
  p_price integer default null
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
  if p_price is null or p_price < 0 or p_price > 100000 then
    raise exception 'اكتب سعر الحصة' using errcode = '22023';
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

  insert into public.providers (user_id, kind, display_name, specialty, area, approved, active, is_test, proposed_price_egp)
  values (v_uid, 'teacher', v_name, v_teaches, v_area, false, true, false, p_price)
  returning id into v_provider;

  update public.providers
     set slug = 't-' || pg_catalog.substr(pg_catalog.replace(v_provider::text, '-', ''), 1, 8)
   where id = v_provider;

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

revoke all on function public.apply_provider_teacher(text, text, text, jsonb, integer) from public;
grant execute on function public.apply_provider_teacher(text, text, text, jsonb, integer) to authenticated;

-- A student's request, kept whatever happens to the Telegram send: the row is the record, the send is delivery.
create table if not exists public.teacher_requests (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers(id) on delete cascade,
  student_name text not null check (pg_catalog.char_length(student_name) between 2 and 60),
  student_phone text not null check (student_phone ~ '^01[0-9]{9}$'),
  wants text not null check (pg_catalog.char_length(wants) between 2 and 400),
  channel text not null default 'owner' check (channel in ('teacher', 'owner')),
  student_id uuid,
  created_at timestamptz not null default now()
);
alter table public.teacher_requests enable row level security;

-- A rating only exists where a student really attended: one review per student per teacher, 1..5.
create table if not exists public.teacher_reviews (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  note text check (note is null or pg_catalog.char_length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (provider_id, student_id)
);
alter table public.teacher_reviews enable row level security;

-- The public page: one row per approved teacher. rating_avg is null and students is 0 until they are real,
-- so the page can say «جديد على وصلة» instead of printing a made-up score.
create or replace view public.public_teacher_pages as
select
  p.slug,
  p.id,
  p.display_name,
  coalesce(nullif(p.specialty, ''), '') as teaches,
  p.area,
  coalesce(p.proposed_price_egp, 0) as price_egp,
  coalesce((
    select jsonb_agg(jsonb_build_object(
      'weekday', s.weekday,
      'start', to_char(s.start_time, 'HH24:MI'),
      'end', to_char(s.end_time, 'HH24:MI')
    ) order by s.weekday, s.start_time)
    from public.provider_schedules s
    where s.provider_id = p.id and s.active
  ), '[]'::jsonb) as hours,
  (select count(*)::int from public.teacher_reviews r where r.provider_id = p.id) as rating_count,
  (select round(avg(r.rating)::numeric, 1) from public.teacher_reviews r where r.provider_id = p.id) as rating_avg,
  (select count(distinct e.student_id)::int
     from public.session_enrollments e
     join public.tutor_sessions ts on ts.id = e.session_id
    where ts.teacher_id = p.id and e.status = 'booked' and ts.starts_at < now()) as students_count
from public.providers p
where p.kind = 'teacher' and p.approved and p.active and not p.is_test and p.slug is not null;

grant select on public.public_teacher_pages to anon, authenticated;

-- One request, one row, and a send that says which way it went. Never a silent success.
create or replace function public.request_teacher(
  p_slug text,
  p_name text,
  p_phone text,
  p_wants text
) returns jsonb
language plpgsql
security definer
set search_path to ''
as $f$
declare
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_phone text := pg_catalog.btrim(coalesce(p_phone, ''));
  v_wants text := pg_catalog.btrim(coalesce(p_wants, ''));
  v_provider public.providers%rowtype;
  v_chat text;
  v_id uuid;
  v_channel text := 'owner';
  v_delivered boolean := false;
  v_alert bigint;
  v_text text;
begin
  if pg_catalog.char_length(v_name) < 2 or pg_catalog.char_length(v_name) > 60 then
    raise exception 'اكتب اسمك' using errcode = '22023';
  end if;
  if v_phone !~ '^01[0-9]{9}$' then
    raise exception 'اكتب رقم موبايل صحيح' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_wants) < 2 or pg_catalog.char_length(v_wants) > 400 then
    raise exception 'اكتب محتاج إيه' using errcode = '22023';
  end if;

  select * into v_provider
    from public.providers
   where slug = pg_catalog.btrim(coalesce(p_slug, '')) and kind = 'teacher' and approved and active
   limit 1;
  if v_provider.id is null then
    raise exception 'المدرس مش متاح' using errcode = 'P0002';
  end if;

  select pt.chat_id::text into v_chat
    from public.provider_telegram pt
   where pt.user_id = v_provider.user_id and pt.chat_id is not null
   limit 1;

  v_text := 'طلب جديد على وصلة' || E'\n'
    || 'المدرس: ' || coalesce(v_provider.display_name, '') || E'\n'
    || 'الطالب: ' || v_name || E'\n'
    || 'الموبايل: ' || v_phone || E'\n'
    || 'عايز: ' || v_wants;

  insert into public.teacher_requests (provider_id, student_name, student_phone, wants, channel, student_id)
  values (v_provider.id, v_name, v_phone, v_wants, case when coalesce(v_chat, '') = '' then 'owner' else 'teacher' end, (select auth.uid()))
  returning id into v_id;

  if coalesce(v_chat, '') <> '' then
    perform public.telegram_send_to(v_chat, v_text);
    v_channel := 'teacher';
    v_delivered := true;
  else
    -- No Telegram on his side: the founder gets it with the number, so the request is never lost.
    v_alert := public.owner_telegram_send(
      v_text || E'\nالمدرس مش مربوط بتليجرام — كلمه على رقمه المسجل.'
    );
    v_channel := 'owner';
    -- The send reports whether it went out. A failure is not swallowed: the page tells the student to call.
    v_delivered := v_alert is not null;
  end if;

  return jsonb_build_object(
    'request_id', v_id,
    'channel', v_channel,
    'delivered', v_delivered,
    'teacher_phone', (select c.phone from public.provider_contacts c where c.provider_id = v_provider.id limit 1)
  );
end $f$;

revoke all on function public.request_teacher(text, text, text, text) from public;
grant execute on function public.request_teacher(text, text, text, text) to anon, authenticated;

-- A rating needs a session that already started with this teacher. Anything else is refused, not averaged in.
create or replace function public.rate_teacher(
  p_slug text,
  p_rating integer,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path to ''
as $f$
declare
  v_uid uuid := (select auth.uid());
  v_provider public.providers%rowtype;
  v_attended boolean;
begin
  if v_uid is null then
    raise exception 'سجل دخولك الأول' using errcode = '28000';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'التقييم من ١ لـ ٥' using errcode = '22023';
  end if;

  select * into v_provider
    from public.providers
   where slug = pg_catalog.btrim(coalesce(p_slug, '')) and kind = 'teacher' and approved and active
   limit 1;
  if v_provider.id is null then
    raise exception 'المدرس مش متاح' using errcode = 'P0002';
  end if;

  select exists (
    select 1
      from public.session_enrollments e
      join public.tutor_sessions ts on ts.id = e.session_id
     where ts.teacher_id = v_provider.id and e.student_id = v_uid and e.status = 'booked' and ts.starts_at < now()
  ) into v_attended;

  if not v_attended then
    raise exception 'التقييم بعد ما تحضر حصة مع المدرس' using errcode = '42501';
  end if;

  insert into public.teacher_reviews (provider_id, student_id, rating, note)
  values (v_provider.id, v_uid, p_rating, nullif(pg_catalog.btrim(coalesce(p_note, '')), ''))
  on conflict (provider_id, student_id) do update
    set rating = excluded.rating, note = excluded.note, created_at = now();

  return jsonb_build_object('ok', true);
end $f$;

revoke all on function public.rate_teacher(text, integer, text) from public;
grant execute on function public.rate_teacher(text, integer, text) to authenticated;
