-- «خد رقمك»: a patient takes a turn at a directory clinic with a name and a phone, no account,
-- and the clinic reads its own queue from a board screen reachable only with the facility key.
-- Queue for the health directory (test backend first). A patient takes a number without an account;
-- the clinic board is reachable only with the facility's board key, never by guessing a slug.
create table if not exists public.clinic_queue_boards (
  facility_slug text primary key references public.clinic_directory(slug) on delete cascade,
  board_key uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);

create table if not exists public.clinic_queue_tickets (
  id uuid primary key default gen_random_uuid(),
  facility_slug text not null references public.clinic_directory(slug) on delete cascade,
  day date not null,
  visit_type text not null default 'كشف',
  patient_name text not null,
  patient_phone text not null,
  ticket_no integer not null,
  status text not null default 'waiting' check (status in ('waiting','called','done','cancelled')),
  created_at timestamptz not null default now(),
  called_at timestamptz,
  unique (facility_slug, day, ticket_no)
);
create index if not exists clinic_queue_tickets_day_idx on public.clinic_queue_tickets (facility_slug, day, status, ticket_no);

alter table public.clinic_queue_boards enable row level security;
alter table public.clinic_queue_tickets enable row level security;

create or replace function public.clinic_board_key(p_slug text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_key uuid;
begin
  insert into public.clinic_queue_boards (facility_slug) values (p_slug)
  on conflict (facility_slug) do nothing;
  select board_key into v_key from public.clinic_queue_boards where facility_slug = p_slug;
  return v_key;
end $$;

create or replace function public.clinic_take_ticket(p_slug text, p_day date, p_visit_type text, p_name text, p_phone text)
returns table (ticket_id uuid, ticket_no integer, ahead integer, waiting integer, day date)
language plpgsql security definer set search_path = public as $$
declare
  v_slug text := pg_catalog.btrim(coalesce(p_slug, ''));
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_type text := coalesce(nullif(pg_catalog.btrim(coalesce(p_visit_type, '')), ''), 'كشف');
  v_no integer;
  v_id uuid;
begin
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
end $$;

create or replace function public.clinic_ticket_view(p_ticket uuid)
returns table (ticket_no integer, ahead integer, waiting integer, now_serving integer, status text,
               facility_name text, day date, visit_type text)
language sql security definer set search_path = public as $$
  select t.ticket_no,
    (select count(*)::int from public.clinic_queue_tickets o
      where o.facility_slug = t.facility_slug and o.day = t.day and o.status = 'waiting' and o.ticket_no < t.ticket_no),
    (select count(*)::int from public.clinic_queue_tickets o
      where o.facility_slug = t.facility_slug and o.day = t.day and o.status in ('waiting','called')),
    (select max(c.ticket_no) from public.clinic_queue_tickets c
      where c.facility_slug = t.facility_slug and c.day = t.day and c.status = 'called'),
    t.status, d.name, t.day, t.visit_type
  from public.clinic_queue_tickets t
  join public.clinic_directory d on d.slug = t.facility_slug
  where t.id = p_ticket;
$$;

create or replace function public.clinic_board(p_slug text, p_key uuid, p_day date)
returns table (now_serving integer, today_total integer, waiting_count integer, done_count integer,
               tickets jsonb)
language plpgsql security definer set search_path = public as $$
declare v_ok boolean;
begin
  select exists (select 1 from public.clinic_queue_boards b where b.facility_slug = p_slug and b.board_key = p_key) into v_ok;
  if not v_ok then raise exception 'board_denied' using errcode = 'P0001'; end if;
  return query
  select
    (select max(t.ticket_no) from public.clinic_queue_tickets t
      where t.facility_slug = p_slug and t.day = p_day and t.status = 'called'),
    (select count(*)::int from public.clinic_queue_tickets t
      where t.facility_slug = p_slug and t.day = p_day),
    (select count(*)::int from public.clinic_queue_tickets t
      where t.facility_slug = p_slug and t.day = p_day and t.status = 'waiting'),
    (select count(*)::int from public.clinic_queue_tickets t
      where t.facility_slug = p_slug and t.day = p_day and t.status = 'done'),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'no', t.ticket_no, 'name', t.patient_name, 'type', t.visit_type, 'status', t.status)
        order by t.ticket_no), '[]'::jsonb)
      from public.clinic_queue_tickets t
      where t.facility_slug = p_slug and t.day = p_day and t.status in ('waiting','called'));
end $$;

create or replace function public.clinic_board_call_next(p_slug text, p_key uuid, p_day date)
returns integer language plpgsql security definer set search_path = public as $$
declare v_ok boolean; v_next record;
begin
  select exists (select 1 from public.clinic_queue_boards b where b.facility_slug = p_slug and b.board_key = p_key) into v_ok;
  if not v_ok then raise exception 'board_denied' using errcode = 'P0001'; end if;
  update public.clinic_queue_tickets t set status = 'done'
    where t.facility_slug = p_slug and t.day = p_day and t.status = 'called';
  select t.id, t.ticket_no into v_next from public.clinic_queue_tickets t
    where t.facility_slug = p_slug and t.day = p_day and t.status = 'waiting'
    order by t.ticket_no limit 1;
  if v_next.id is null then return null; end if;
  update public.clinic_queue_tickets set status = 'called', called_at = now() where id = v_next.id;
  return v_next.ticket_no;
end $$;

create or replace function public.clinic_board_set_status(p_slug text, p_key uuid, p_ticket uuid, p_status text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_ok boolean;
begin
  select exists (select 1 from public.clinic_queue_boards b where b.facility_slug = p_slug and b.board_key = p_key) into v_ok;
  if not v_ok then raise exception 'board_denied' using errcode = 'P0001'; end if;
  if p_status not in ('waiting','called','done','cancelled') then raise exception 'status_invalid' using errcode = 'P0001'; end if;
  update public.clinic_queue_tickets t set status = p_status,
    called_at = case when p_status = 'called' then now() else t.called_at end
  where t.id = p_ticket and t.facility_slug = p_slug;
  return found;
end $$;

revoke all on function public.clinic_board_key(text) from public;
revoke all on function public.clinic_take_ticket(text, date, text, text, text) from public;
revoke all on function public.clinic_ticket_view(uuid) from public;
revoke all on function public.clinic_board(text, uuid, date) from public;
revoke all on function public.clinic_board_call_next(text, uuid, date) from public;
revoke all on function public.clinic_board_set_status(text, uuid, uuid, text) from public;
grant execute on function public.clinic_take_ticket(text, date, text, text, text) to anon, authenticated;
grant execute on function public.clinic_ticket_view(uuid) to anon, authenticated;
grant execute on function public.clinic_board(text, uuid, date) to anon, authenticated;
grant execute on function public.clinic_board_call_next(text, uuid, date) to anon, authenticated;
grant execute on function public.clinic_board_set_status(text, uuid, uuid, text) to anon, authenticated;
