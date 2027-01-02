-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- 1) preview_login: service role only (was executable by anon and public, tokens never burned).
-- 2) shared rate limiter: public.rate_events + public.rate_allow(key, limit, window).
-- 3) clinic_take_ticket: per-client 20/10min and per-facility 200/hour, still open to anon.
-- 4) customer_bind_channels: service role only (nothing in the app calls it).
-- 5) account_recovery_create: 5/hour per IP on top of the existing per-identifier and global caps.
revoke execute on function public.preview_login(text) from public, anon, authenticated;
grant execute on function public.preview_login(text) to service_role;
update public.preview_logins set expires_at = now() where expires_at > now();

-- NOTE on the limiter and exceptions: rate_allow() records a hit inside the calling
-- statement, so a call that raises an exception rolls its own hit back. That is fine here
-- because the abuse path completes: a script hitting a valid clinic slug does insert tickets,
-- those commits keep the counter, and the cap bites. Only the rejected calls leave no trace.
-- Never rely on rate_allow() to count *refused* attempts; count committed work.

-- 1) shared rate limiter
create table if not exists public.rate_events (
  id bigserial primary key,
  key text not null,
  created_at timestamptz not null default now()
);
alter table public.rate_events enable row level security;
revoke all on public.rate_events from public, anon, authenticated;
create index if not exists rate_events_key_idx on public.rate_events (key, created_at desc);

create or replace function public.rate_allow(p_key text, p_limit int, p_window interval)
returns boolean language plpgsql security definer set search_path to '' as $fn$
declare v_n int;
begin
  if p_key is null or p_key = '' then return true; end if;
  delete from public.rate_events where created_at < now() - interval '1 day';
  select count(*) into v_n from public.rate_events where key = p_key and created_at > now() - p_window;
  if v_n >= p_limit then return false; end if;
  insert into public.rate_events (key) values (p_key);
  return true;
end $fn$;
revoke all on function public.rate_allow(text, int, interval) from public, anon, authenticated;

-- 2) clinic_take_ticket: keep it open for walk-in patients, add a per-client and per-day cap
create or replace function public.clinic_take_ticket(p_slug text, p_day date, p_visit_type text, p_name text, p_phone text)
returns table(ticket_id uuid, ticket_no integer, ahead integer, waiting integer, day date)
language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_slug text := pg_catalog.btrim(coalesce(p_slug, ''));
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_type text := coalesce(nullif(pg_catalog.btrim(coalesce(p_visit_type, '')), ''), 'كشف');
  v_ip text;
  v_no integer;
  v_id uuid;
begin
  begin
    v_ip := nullif(pg_catalog.btrim(coalesce(current_setting('request.headers', true)::json ->> 'x-real-ip', '')), '');
    if v_ip is null then
      v_ip := nullif(pg_catalog.btrim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', -1)), '');
    end if;
  exception when others then
    v_ip := null;
  end;

  if not public.rate_allow('clinic:' || coalesce(v_ip, 'noip'), 20, interval '10 minutes') then
    raise exception 'محاولات كتير في وقت قصير. استنى دقيقة وجرّب تاني' using errcode = '54000';
  end if;

  if not exists (select 1 from public.clinic_directory d where d.slug = v_slug and d.published and not d.is_test) then
    raise exception 'facility_not_found' using errcode = 'P0001';
  end if;
  if p_day is null or p_day < current_date or p_day > current_date + 14 then
    raise exception 'day_out_of_range' using errcode = 'P0001';
  end if;
  if length(v_name) < 2 or length(v_name) > 60 then
    raise exception 'name_invalid' using errcode = 'P0001';
  end if;
  if v_phone !~ '^01[0-9]{9}$' then
    raise exception 'phone_invalid' using errcode = 'P0001';
  end if;

  select t.id, t.ticket_no into v_id, v_no
  from public.clinic_queue_tickets t
  where t.facility_slug = v_slug and t.day = p_day and t.patient_phone = v_phone and t.status = 'waiting'
  limit 1;

  if v_id is null then
    if not public.rate_allow('clinicday:' || v_slug || ':' || p_day::text, 200, interval '1 hour') then
      raise exception 'الطابور واقف دلوقتي. جرّب بعد شوية' using errcode = '54000';
    end if;
    select coalesce(max(t.ticket_no), 0) + 1 into v_no
    from public.clinic_queue_tickets t where t.facility_slug = v_slug and t.day = p_day;
    insert into public.clinic_queue_tickets (facility_slug, day, visit_type, patient_name, patient_phone, ticket_no)
    values (v_slug, p_day, v_type, v_name, v_phone, v_no)
    returning id into v_id;
  end if;

  return query
  select v_id, v_no,
    (select count(*)::int from public.clinic_queue_tickets t
      where t.facility_slug = v_slug and t.day = p_day and t.status = 'waiting' and t.ticket_no < v_no),
    (select count(*)::int from public.clinic_queue_tickets t
      where t.facility_slug = v_slug and t.day = p_day and t.status in ('waiting','called')),
    p_day;
end $function$;

-- 3) customer_bind_channels: nothing in the app calls it; service role only
revoke execute on function public.customer_bind_channels(uuid) from public, anon, authenticated;
grant execute on function public.customer_bind_channels(uuid) to service_role;

-- 4) account_recovery_create stays open for the forgot-password page, add a per-client cap
create or replace function public.account_recovery_create(p_identifier text, p_note text)
returns text language plpgsql security definer set search_path to ''
as $function$
declare
  v_id text := left(btrim(coalesce(p_identifier, '')), 120);
  v_digits text := regexp_replace(coalesce(p_identifier, ''), '\D', '', 'g');
  v_phone text;
  v_note text := btrim(coalesce(p_note, ''));
  v_uid uuid;
  v_name text;
  v_account_phone text;
  v_ref text;
  v_try int := 0;
  v_same int;
  v_total int;
  v_ip text;
begin
  if char_length(v_id) < 5 then
    raise exception 'اكتب رقم الموبايل أو البريد اللي سجلت بيه' using errcode = '22023';
  end if;
  if char_length(v_note) < 5 then
    raise exception 'اكتب في سطر إيه اللي حصل' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then v_note := left(v_note, 500); end if;

  begin
    v_ip := nullif(btrim(coalesce(current_setting('request.headers', true)::json ->> 'x-real-ip', '')), '');
    if v_ip is null then
      v_ip := nullif(btrim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', -1)), '');
    end if;
  exception when others then
    v_ip := null;
  end;
  if not public.rate_allow('recovery:' || coalesce(v_ip, 'noip'), 5, interval '1 hour') then
    raise exception 'وصلتنا طلبات كتير من هنا. حاول بعد شوية' using errcode = '54000';
  end if;

  v_phone := case
    when v_digits ~ '^01[0-25][0-9]{8}$' then v_digits
    when v_digits ~ '^201[0-25][0-9]{8}$' then '0' || substr(v_digits, 3)
    else null end;

  select count(*) into v_same from public.account_recovery_requests
   where created_at > now() - interval '1 hour'
     and (identifier = v_id or (v_phone is not null and phone_norm = v_phone));
  if v_same >= 3 then
    raise exception 'وصلتنا طلباتك بالفعل. استنى شوية قبل ما تبعت تاني' using errcode = '54000';
  end if;
  select count(*) into v_total from public.account_recovery_requests
   where created_at > now() - interval '1 hour';
  if v_total >= 40 then
    raise exception 'الطلبات كتير دلوقتي. حاول بعد شوية' using errcode = '54000';
  end if;

  if v_phone is not null then
    select p.id, nullif(btrim(p.full_name), ''), p.phone
      into v_uid, v_name, v_account_phone
      from public.profiles p where p.phone = v_phone limit 1;
  else
    select p.id, nullif(btrim(p.full_name), ''), p.phone
      into v_uid, v_name, v_account_phone
      from public.profiles p join auth.users u on u.id = p.id
     where lower(u.email) = lower(v_id) limit 1;
  end if;

  loop
    v_ref := 'RC-' || upper(substr(translate(encode(extensions.gen_random_bytes(8), 'base64'), '+/=OIl01', 'XYZ'), 1, 6));
    exit when not exists (select 1 from public.account_recovery_requests where ref = v_ref);
    v_try := v_try + 1;
    if v_try > 8 then raise exception 'تعذر إنشاء رقم المتابعة. حاول تاني' using errcode = '55000'; end if;
  end loop;

  insert into public.account_recovery_requests
    (ref, identifier, phone_norm, matched_user_id, matched_name, matched_phone, note)
  values (v_ref, v_id, v_phone, v_uid, v_name, v_account_phone, v_note);

  return v_ref;
end $function$;
