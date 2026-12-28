-- A one-tap login for a preview: the doctor opens a link, the app trades the token for a fresh
-- password and signs in. The token is single-use and short-lived, and the password never leaves
-- the response body. Built for showing a clinic to the doctor himself, not for general use.

create table if not exists public.preview_logins (
  token text primary key,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.preview_logins enable row level security;
revoke all on public.preview_logins from anon, authenticated;

create or replace function public.preview_login(p_token text)
returns table(email text, password text)
language plpgsql
security definer
set search_path = ''
as $function$
declare v_email text; v_pw text;
begin
  select l.email into v_email
  from public.preview_logins l
  where l.token = p_token and l.used_at is null and l.expires_at > now();

  if v_email is null then
    raise exception 'اللينك ده انتهى أو اتستخدم قبل كده' using errcode = '28000';
  end if;

  v_pw := encode(extensions.gen_random_bytes(12), 'hex');
  update auth.users u
     set encrypted_password = extensions.crypt(v_pw, extensions.gen_salt('bf', 10)),
         updated_at = now()
   where u.email = v_email;

  update public.preview_logins set used_at = now() where token = p_token;

  return query select v_email, v_pw;
end;
$function$;

grant execute on function public.preview_login(text) to anon, authenticated;
