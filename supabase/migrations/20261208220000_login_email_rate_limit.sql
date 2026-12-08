-- wasla_login_email turns a phone number into the real login email so the app can sign in by phone
-- without SMS. It compares the password against auth.users.encrypted_password, which makes it a
-- password oracle: anyone with the publishable key could guess a password through it, faster than
-- Supabase's own token endpoint and without its rate limit.
--
-- This keeps the same contract (returns the email on success, null on any failure, so a caller
-- cannot tell "no such number" from "wrong password") and adds a limit inside the function itself:
--   5 failed attempts per phone in 15 minutes
--   20 failed attempts per IP in 15 minutes
--   a locked call still returns null and is logged as 'locked'
-- Every attempt is recorded in public.login_attempts, which no API role can read.

create table if not exists public.login_attempts (
  id bigserial primary key,
  phone_local text,
  ip text,
  outcome text not null,
  created_at timestamptz not null default now()
);
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from public, anon, authenticated;
create index if not exists login_attempts_phone_idx on public.login_attempts (phone_local, created_at desc);
create index if not exists login_attempts_ip_idx on public.login_attempts (ip, created_at desc);

-- Nightly-ish cleanup so the table cannot grow without bound.
create or replace function public.login_attempts_purge() returns void
language sql security definer set search_path = '' as $$
  delete from public.login_attempts where created_at < now() - interval '30 days';
$$;
revoke all on function public.login_attempts_purge() from public, anon, authenticated;

create or replace function public.wasla_login_email(p_phone text, p_password text)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_local text;
  v_email text;
  v_hash text;
  v_ip text;
  v_phone_fails int;
  v_ip_fails int;
  v_window constant interval := interval '15 minutes';
  v_phone_limit constant int := 5;
  v_ip_limit constant int := 20;
begin
  if p_phone is null or p_password is null then return null; end if;
  v_local := '0' || right(regexp_replace(p_phone, '\D', '', 'g'), 10);
  if v_local !~ '^01[0-9]{9}$' then return null; end if;

  -- PostgREST puts the client address in x-forwarded-for; a direct SQL call has no headers.
  begin
    v_ip := nullif(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1), '');
    v_ip := nullif(btrim(v_ip), '');
  exception when others then
    v_ip := null;
  end;

  select count(*) filter (where phone_local = v_local),
         count(*) filter (where v_ip is not null and ip = v_ip)
    into v_phone_fails, v_ip_fails
    from public.login_attempts
   where created_at > now() - v_window
     and outcome in ('bad', 'locked');

  if v_phone_fails >= v_phone_limit or v_ip_fails >= v_ip_limit then
    insert into public.login_attempts (phone_local, ip, outcome) values (v_local, v_ip, 'locked');
    return null;
  end if;

  select u.email, u.encrypted_password into v_email, v_hash
    from public.profiles p
    join auth.users u on u.id = p.id
   where p.phone = v_local
   limit 1;

  if v_email is null or v_hash is null then
    insert into public.login_attempts (phone_local, ip, outcome) values (v_local, v_ip, 'bad');
    return null;
  end if;
  if v_email like '%@wasla.app' then
    insert into public.login_attempts (phone_local, ip, outcome) values (v_local, v_ip, 'bad');
    return null;
  end if;
  if extensions.crypt(p_password, v_hash) <> v_hash then
    insert into public.login_attempts (phone_local, ip, outcome) values (v_local, v_ip, 'bad');
    return null;
  end if;

  insert into public.login_attempts (phone_local, ip, outcome) values (v_local, v_ip, 'ok');
  return v_email;
end $function$;

revoke all on function public.wasla_login_email(text, text) from public;
grant execute on function public.wasla_login_email(text, text) to anon, authenticated;
