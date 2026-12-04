-- Recovery for accounts that sign up with a phone: an optional email the customer gives
-- at signup becomes the account's real address, so Supabase's recovery mail reaches an inbox
-- he can open. Phone sign-in keeps working through wasla_login_email below.
--
-- The fallback that always works is the operations console reset, which needs no email at all.

alter table public.profiles add column if not exists email text;

-- The profile keeps the customer's own address: from signup metadata, and from the auth record
-- once a signed-in customer adds or changes one.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare v_phone text; v_email text;
begin
  v_phone := coalesce(
    nullif(new.raw_user_meta_data->>'phone', ''),
    case when new.phone is not null then '0' || right(regexp_replace(new.phone, '\D', '', 'g'), 10) end);
  v_email := lower(btrim(coalesce(nullif(new.raw_user_meta_data->>'contact_email', ''), '')));
  insert into public.profiles (id, full_name, phone, email)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 'مستخدم'),
    case when v_phone ~ '^01[0-9]{9}$' then v_phone else null end,
    case when v_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$' then v_email else null end)
  on conflict (id) do nothing;
  return new;
end $function$;

create or replace function public.sync_profile_email() returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if new.email is distinct from old.email
     and new.email is not null
     and new.email not like '%@wasla.app' then
    update public.profiles set email = lower(new.email) where id = new.id;
  end if;
  return new;
end $function$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function public.sync_profile_email();

-- Phone sign-in for an account whose login is a real email: the password is checked here, so a
-- wrong password and an unknown phone look the same and no address is handed out.
create or replace function public.wasla_login_email(p_phone text, p_password text)
returns text
language plpgsql security definer set search_path to '' as $function$
declare
  v_local text;
  v_email text;
  v_hash text;
begin
  if p_phone is null or p_password is null then return null; end if;
  v_local := '0' || right(regexp_replace(p_phone, '\D', '', 'g'), 10);
  if v_local !~ '^01[0-9]{9}$' then return null; end if;

  select u.email, u.encrypted_password into v_email, v_hash
    from public.profiles p
    join auth.users u on u.id = p.id
   where p.phone = v_local
   limit 1;

  if v_email is null or v_hash is null then return null; end if;
  if v_email like '%@wasla.app' then return null; end if;
  if extensions.crypt(p_password, v_hash) <> v_hash then return null; end if;
  return v_email;
end $function$;

grant execute on function public.wasla_login_email(text, text) to anon, authenticated;

-- Console reset: the fallback that always works. Finds the customer whether he signed up by
-- phone or by email, and is open to the operations team as well as the founder.
create or replace function public.admin_reset_user_password(p_phone text, p_new_password text)
returns text
language plpgsql security definer set search_path to '' as $function$
declare
  v_caller_role text;
  v_user_id uuid;
  v_local text;
begin
  select role into v_caller_role from public.profiles where id = auth.uid();
  if v_caller_role not in ('admin', 'staff') then
    raise exception 'الصفحة دي لفريق التشغيل بس' using errcode = '42501';
  end if;

  if p_phone is null or p_phone !~ '^01[0-25][0-9]{8}$' then
    raise exception 'رقم الموبايل غير صحيح' using errcode = '22023';
  end if;

  if p_new_password is null or length(p_new_password) < 8 then
    raise exception 'الرقم السري الجديد لازم 8 أحرف على الأقل' using errcode = '22023';
  end if;

  v_local := btrim(p_phone);
  select id into v_user_id from auth.users where email = v_local || '@wasla.app';
  if v_user_id is null then
    select p.id into v_user_id from public.profiles p where p.phone = v_local limit 1;
  end if;
  if v_user_id is null then
    raise exception 'الرقم ده مش متسجل عندنا' using errcode = '22023';
  end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = v_user_id;

  return 'تم تغيير الرقم السري للمستخدم';
end $function$;

grant execute on function public.admin_reset_user_password(text, text) to authenticated;
