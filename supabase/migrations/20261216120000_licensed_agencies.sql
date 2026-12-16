-- A licensed labour-recruitment agency (شركة إلحاق عمالة بالخارج), shown the safe way.
--
-- What this page is: the licence data, the worker's legal rights, where to complain, and one report
-- button with two fixed reasons. What it must never be: a jobs board, an application form, a place to
-- upload a passport or a CV, a payment surface, or anything that reads as government endorsement.
--
-- Structural guarantees:
--   * An agency is NOT a row in public.providers, so no order, cart, service item, booking or file
--     can point at it: public.orders.provider_id references providers(id) and there is no such row.
--   * No storage bucket and no policy are created for agencies, so there is nowhere to put a document.
--   * A defensive trigger refuses any providers row with kind = 'agency', so the catalogue can never
--     start offering an agency even if someone tries to insert one by hand.
--   * The public view exposes licence display fields only. It has no price, no slots, no capacity and
--     no order hook, so nothing in the app can build an order from it.

create table if not exists public.agencies (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  display_name text not null,
  license_no text not null,
  license_issued_on date,
  license_expires_on date,
  office_address text,
  license_checked_at timestamptz,
  approved boolean not null default false,
  active boolean not null default true,
  is_test boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists agencies_slug_idx on public.agencies (slug);

alter table public.agencies enable row level security;
revoke all on public.agencies from public, anon, authenticated;

-- The public read: licence display fields only, and only while the row is approved, active and not a test row.
create or replace view public.public_agencies as
  select slug, display_name, license_no, license_issued_on, license_expires_on, office_address, license_checked_at
    from public.agencies
   where approved and active and not is_test;
grant select on public.public_agencies to anon, authenticated;

-- Reports: a reason only. No body, no attachment, no phone number, nothing that could become an order.
create table if not exists public.agency_reports (
  id uuid primary key default gen_random_uuid(),
  agency_slug text not null,
  reason text not null check (reason in ('money', 'visa')),
  created_at timestamptz not null default now()
);
create index if not exists agency_reports_created_idx on public.agency_reports (created_at desc);
alter table public.agency_reports enable row level security;
revoke all on public.agency_reports from public, anon, authenticated;

create or replace function public.agency_report(p_slug text, p_reason text)
returns void
language plpgsql security definer set search_path to ''
as $f$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_recent int;
begin
  if v_reason not in ('money', 'visa') then
    raise exception 'سبب البلاغ غير صحيح' using errcode = '22023';
  end if;
  if not exists (select 1 from public.public_agencies where slug = v_slug) then
    raise exception 'الوكالة مش موجودة' using errcode = '22023';
  end if;
  select count(*) into v_recent from public.agency_reports where created_at > now() - interval '1 hour';
  if v_recent >= 30 then
    raise exception 'بلاغات كتير في وقت قصير. استنى شوية' using errcode = '54000';
  end if;
  insert into public.agency_reports (agency_slug, reason) values (v_slug, v_reason);
end $f$;
revoke all on function public.agency_report(text, text) from public;
grant execute on function public.agency_report(text, text) to anon, authenticated;

-- Defensive: an agency can never become an orderable provider, whatever writes it.
create or replace function public.providers_block_agency_kind()
returns trigger
language plpgsql
as $f$
begin
  if lower(coalesce(new.kind, '')) = 'agency' then
    raise exception 'الوكالات مش مقدم خدمة قابل للطلب' using errcode = '42501';
  end if;
  return new;
end $f$;
drop trigger if exists providers_block_agency_kind on public.providers;
create trigger providers_block_agency_kind before insert or update on public.providers
for each row execute function public.providers_block_agency_kind();
revoke all on function public.providers_block_agency_kind() from public, anon, authenticated;

-- One unmistakable placeholder agency for the test environment. Not a real licence, not a real company.
-- is_test stays false so the row renders on the test site; the page itself carries the «تجريبي في بيئة
-- الاختبار» banner, so nobody can mistake it for a live agency. Apply this migration on the test project only.
insert into public.agencies (slug, display_name, license_no, license_issued_on, license_expires_on, office_address, license_checked_at, approved, active, is_test)
values (
  'test-agency-0001',
  'وكالة تجريبية — بيانات وهمية (مش شركة حقيقية)',
  'TEST-0000-0000',
  '2025-01-01',
  '2027-01-01',
  'عنوان تجريبي — مش عنوان حقيقي، شبين القناطر',
  '2026-12-16 07:00:00+00',
  true, true, false
)
on conflict (slug) do nothing;
