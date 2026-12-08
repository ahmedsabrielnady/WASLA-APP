-- «مش قادر تدخل؟»: a signed-out person whose account is a phone number with no recovery email can ask a
-- human for help. The request lands in one queue that staff read in the operations console. Nothing is
-- sent from here, no message is promised, and the answer is the same whether or not the identifier
-- matches an account, so the queue cannot be used to probe who has signed up.

create table if not exists public.account_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  identifier text not null,
  phone_norm text,
  matched_user_id uuid references auth.users(id) on delete set null,
  matched_name text,
  matched_phone text,
  note text not null check (char_length(note) between 5 and 500),
  status text not null default 'open' check (status in ('open','handled')),
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  handled_by uuid
);
create index if not exists account_recovery_open_idx
  on public.account_recovery_requests (created_at desc) where status = 'open';

alter table public.account_recovery_requests enable row level security;
revoke all on public.account_recovery_requests from public, anon, authenticated;

-- Called by a signed-out visitor: anon only, never a signed-in session.
create or replace function public.account_recovery_create(p_identifier text, p_note text)
returns text
language plpgsql security definer set search_path to ''
as $f$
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
begin
  if char_length(v_id) < 5 then
    raise exception 'اكتب رقم الموبايل أو البريد اللي سجلت بيه' using errcode = '22023';
  end if;
  if char_length(v_note) < 5 then
    raise exception 'اكتب في سطر إيه اللي حصل' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then v_note := left(v_note, 500); end if;

  v_phone := case
    when v_digits ~ '^01[0-25][0-9]{8}$' then v_digits
    when v_digits ~ '^201[0-25][0-9]{8}$' then '0' || substr(v_digits, 3)
    else null end;

  -- A person may ask a few times; the queue cannot be flooded from one place.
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
end $f$;

revoke all on function public.account_recovery_create(text, text) from public, authenticated;
grant execute on function public.account_recovery_create(text, text) to anon;

-- The queue staff work from. The account behind the request is shown next to it.
create or replace function public.staff_account_recovery_open()
returns table(
  id uuid, ref text, identifier text, matched boolean, account_name text,
  account_phone text, account_role text, note text, created_at timestamptz
)
language plpgsql stable security definer set search_path to ''
as $f$
begin
  if not public.is_staff() then
    raise exception 'مسموح للسكرتارية بس' using errcode = '42501';
  end if;
  return query
    select r.id, r.ref, r.identifier, (r.matched_user_id is not null),
           coalesce(nullif(r.matched_name, ''), nullif(btrim(p.full_name), ''), ''),
           coalesce(r.matched_phone, p.phone),
           coalesce(p.role, ''),
           r.note, r.created_at
      from public.account_recovery_requests r
      left join public.profiles p on p.id = r.matched_user_id
     where r.status = 'open'
     order by r.created_at asc
     limit 50;
end $f$;

revoke all on function public.staff_account_recovery_open() from public, anon;
grant execute on function public.staff_account_recovery_open() to authenticated;

create or replace function public.staff_account_recovery_close(p_id uuid)
returns void
language plpgsql security definer set search_path to ''
as $f$
begin
  if not public.is_staff() then
    raise exception 'مسموح للسكرتارية بس' using errcode = '42501';
  end if;
  update public.account_recovery_requests
     set status = 'handled', handled_at = now(), handled_by = (select auth.uid())
   where id = p_id and status = 'open';
end $f$;

revoke all on function public.staff_account_recovery_close(uuid) from public, anon;
grant execute on function public.staff_account_recovery_close(uuid) to authenticated;
