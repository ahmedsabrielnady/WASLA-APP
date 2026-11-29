-- wasla-test ONLY. Draft. Admin-editable app settings (support phone). No value is stored in this file.
create table if not exists public.app_settings (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  value text not null default '' check (length(value) <= 200),
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, anon, authenticated;
create or replace function public.support_contact() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('phone', coalesce((select value from public.app_settings where key = 'support_phone'), ''))
$$;
revoke all on function public.support_contact() from public;
grant execute on function public.support_contact() to anon, authenticated;
create or replace function public.admin_set_support_contact(p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v text := regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g');
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid and role = 'admin') then
    raise exception 'هذه العملية مخصصة للمؤسس فقط' using errcode = '42501'; end if;
  if v <> '' and v !~ '^(01[0-9]{9}|[1-9][0-9]{8,14})$' then raise exception 'رقم غير صالح' using errcode = '22023'; end if;
  insert into public.app_settings(key, value, updated_at) values ('support_phone', v, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;
revoke all on function public.admin_set_support_contact(text) from public, anon;
grant execute on function public.admin_set_support_contact(text) to authenticated;
