-- wasla-test ONLY. Draft: WhatsApp reverse verification (customer-initiated, no paid messages).
-- The customer taps a wa.me link that opens WhatsApp with a prefilled code addressed to Wasla's number,
-- then the webhook confirms the number. Nothing is sent by us, so no per-message charge applies.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.whatsapp_verification_codes (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_verification_codes_phone_idx on public.whatsapp_verification_codes (phone, created_at desc);
alter table public.whatsapp_verification_codes enable row level security;
revoke all on public.whatsapp_verification_codes from anon, authenticated;

create table if not exists public.verified_phones (
  phone text primary key,
  method text not null default 'whatsapp',
  user_id uuid references auth.users(id) on delete set null,
  verified_at timestamptz not null default now()
);
alter table public.verified_phones enable row level security;
revoke all on public.verified_phones from anon, authenticated;

-- Called from the browser before showing the wa.me link. Rate limited per number and globally.
create or replace function public.whatsapp_issue_code(p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_code text;
  v_recent int;
  v_hour int;
  v_global int;
begin
  if v_phone !~ '^[1-9][0-9]{9,14}$' then
    raise exception 'رقم غير صحيح' using errcode = '22023';
  end if;
  select count(*) into v_recent from public.whatsapp_verification_codes c
   where c.phone = v_phone and c.created_at > now() - interval '60 seconds';
  if v_recent > 0 then
    raise exception 'انتظر دقيقة قبل طلب كود جديد' using errcode = '54000';
  end if;
  select count(*) into v_hour from public.whatsapp_verification_codes c
   where c.phone = v_phone and c.created_at > now() - interval '1 hour';
  if v_hour >= 3 then
    raise exception 'محاولات كثيرة على هذا الرقم. جرب بعد ساعة' using errcode = '54000';
  end if;
  select count(*) into v_global from public.whatsapp_verification_codes c
   where c.created_at > now() - interval '24 hours';
  if v_global >= 500 then
    raise exception 'الخدمة مشغولة حاليًا. جرب بعد قليل' using errcode = '54000';
  end if;
  v_code := pg_catalog.lpad((1 + floor(random() * 900000))::int::text, 6, '0');
  insert into public.whatsapp_verification_codes(phone, code_hash, expires_at)
  values (v_phone, pg_catalog.encode(extensions.digest(v_code, 'sha256'), 'hex'), now() + interval '10 minutes');
  return jsonb_build_object('phone', v_phone, 'code', v_code, 'expires_in_seconds', 600);
end $$;
revoke all on function public.whatsapp_issue_code(text) from public;
grant execute on function public.whatsapp_issue_code(text) to anon, authenticated, service_role;

-- Called by the webhook (service role only) once the customer's WhatsApp message reaches us.
create or replace function public.whatsapp_confirm_code(p_phone text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_code text := pg_catalog.btrim(coalesce(p_code, ''));
  v_row public.whatsapp_verification_codes;
begin
  select * into v_row from public.whatsapp_verification_codes c
   where c.phone = v_phone and c.consumed_at is null
   order by c.created_at desc limit 1;
  if v_row.id is null then return jsonb_build_object('ok', false, 'reason', 'no_code'); end if;
  if v_row.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if v_row.attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'too_many_attempts'); end if;
  if v_row.code_hash <> pg_catalog.encode(extensions.digest(v_code, 'sha256'), 'hex') then
    update public.whatsapp_verification_codes set attempts = attempts + 1 where id = v_row.id;
    return jsonb_build_object('ok', false, 'reason', 'wrong_code');
  end if;
  update public.whatsapp_verification_codes set consumed_at = now() where id = v_row.id;
  insert into public.verified_phones(phone, method) values (v_phone, 'whatsapp')
  on conflict (phone) do update set verified_at = now(), method = 'whatsapp';
  return jsonb_build_object('ok', true, 'phone', v_phone);
end $$;
revoke all on function public.whatsapp_confirm_code(text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_confirm_code(text, text) to service_role;

-- Public read for the UI: is this number verified? Returns a boolean only, never any code or history.
create or replace function public.whatsapp_is_verified(p_phone text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.verified_phones v
     where v.phone = pg_catalog.regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')
  ) $$;
revoke all on function public.whatsapp_is_verified(text) from public;
grant execute on function public.whatsapp_is_verified(text) to anon, authenticated, service_role;

-- Expired or abandoned codes are pruned so the table cannot grow without bound.
create or replace function public.whatsapp_prune_codes() returns int
language sql security definer set search_path = '' as $$
  with gone as (delete from public.whatsapp_verification_codes where created_at < now() - interval '2 days' returning 1)
  select count(*)::int from gone $$;
revoke all on function public.whatsapp_prune_codes() from public, anon, authenticated;
grant execute on function public.whatsapp_prune_codes() to service_role;
