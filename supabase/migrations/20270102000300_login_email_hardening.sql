-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- wasla_login_email hardening: per-IP limit 50 -> 20, last x-forwarded-for entry instead of
-- the caller-supplied first one, and a constant-time failure path so an unknown number and
-- a wrong password cost the same. Contract unchanged: email on success, null on any failure.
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
  v_parts text[];
  v_phone_fails int;
  v_ip_fails int;
  v_window constant interval := interval '15 minutes';
  v_phone_limit constant int := 5;
  v_phone_limit_nodp constant int := 3;
  v_ip_limit constant int := 20;
  v_dummy constant text := '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
begin
  if p_phone is null or p_password is null then return null; end if;
  v_local := '0' || right(regexp_replace(p_phone, '\D', '', 'g'), 10);
  if v_local !~ '^01[0-9]{9}$' then return null; end if;

  -- Client address: x-real-ip is set by the edge proxy; otherwise take the LAST
  -- x-forwarded-for entry (the one appended by the closest proxy). The first entry is
  -- whatever the caller sent, so trusting it lets anyone bypass the per-IP limit.
  begin
    v_ip := nullif(btrim(coalesce(current_setting('request.headers', true)::json ->> 'x-real-ip', '')), '');
    if v_ip is null then
      v_parts := string_to_array(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',');
      if coalesce(array_length(v_parts, 1), 0) >= 1 then
        v_ip := nullif(btrim(v_parts[array_length(v_parts, 1)]), '');
      end if;
    end if;
  exception when others then
    v_ip := null;
  end;

  select count(*) filter (where phone_local = v_local),
         count(*) filter (where v_ip is not null and ip = v_ip)
    into v_phone_fails, v_ip_fails
    from public.login_attempts
   where created_at > now() - v_window
     and outcome in ('bad', 'locked');

  -- With no identifiable client address the per-IP limit cannot bind, so fall back to a
  -- tighter per-phone limit rather than a looser one.
  if v_phone_fails >= (case when v_ip is null then v_phone_limit_nodp else v_phone_limit end)
     or (v_ip is not null and v_ip_fails >= v_ip_limit) then
    insert into public.login_attempts (phone_local, ip, outcome) values (v_local, v_ip, 'locked');
    return null;
  end if;

  select u.email, u.encrypted_password into v_email, v_hash
    from public.profiles p
    join auth.users u on u.id = p.id
   where p.phone = v_local
   limit 1;

  -- Every failure path burns exactly one bcrypt comparison, so an unknown number and a
  -- wrong password cost the same wall time and the response cannot enumerate accounts.
  if v_email is null or v_hash is null then
    perform extensions.crypt(p_password, v_dummy);
    insert into public.login_attempts (phone_local, ip, outcome) values (v_local, v_ip, 'bad');
    return null;
  end if;
  if v_email like '%@wasla.app' then
    perform extensions.crypt(p_password, v_dummy);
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
