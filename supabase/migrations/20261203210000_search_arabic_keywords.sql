-- Arabic-aware search: one normaliser for every search box, per-item keywords,
-- per-category synonyms, and a zero-result log that the analytics plan already wants.

create extension if not exists pg_trgm;

-- Letter folding + diacritic removal, mirrored exactly by src/search.js normalizeArabic().
create or replace function public.wasla_norm(p text) returns text
language sql immutable as $f$
  select btrim(regexp_replace(
    translate(lower(coalesce(p, '')),
      'أإآٱةىؤئکـًٌٍَُِّْ',
      'ااااهيوييك'),
    '\s+', ' ', 'g'))
$f$;

alter table public.products add column if not exists keywords text[] not null default '{}'::text[];
alter table public.services add column if not exists keywords text[] not null default '{}'::text[];

create table if not exists public.category_synonyms (
  category text primary key,
  synonyms text[] not null default '{}'::text[],
  updated_at timestamptz not null default now()
);

alter table public.category_synonyms enable row level security;
drop policy if exists "synonyms are public to read" on public.category_synonyms;
create policy "synonyms are public to read" on public.category_synonyms
  for select to anon, authenticated using (true);
drop policy if exists "admins write synonyms" on public.category_synonyms;
create policy "admins write synonyms" on public.category_synonyms
  for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

insert into public.category_synonyms (category, synonyms) values
  ('market', array['بقالة','سوبر ماركت','زيوت','سمن','أجبان','منظفات','معلبات']),
  ('food', array['مطاعم','أكل','وجبات','ساندويتش','مشويات','فطار','عشاء']),
  ('supplies', array['مستلزمات طبية','صيدلية','ضمادات','مستشفى','أجهزة'])
on conflict (category) do nothing;

create table if not exists public.search_queries (
  id bigserial primary key,
  q text not null,
  normalized text,
  scope text,
  results int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.search_queries enable row level security;
drop policy if exists "anyone can log a search" on public.search_queries;
create policy "anyone can log a search" on public.search_queries
  for insert to anon, authenticated
  with check (char_length(q) between 1 and 120);
drop policy if exists "staff read searches" on public.search_queries;
create policy "staff read searches" on public.search_queries
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')));
create index if not exists search_queries_created_idx on public.search_queries (created_at desc);

-- Ranked product search: exact, then prefix, then substring, then keyword, then trigram similarity.
create or replace function public.wasla_search_products(p_category text, p_q text, p_limit int default 24)
returns table (id bigint, score real)
language sql stable as $f$
  with q as (select public.wasla_norm(p_q) as term),
  scored as (
    select p.id,
      greatest(
        case when public.wasla_norm(p.name) = (select term from q) then 1.0::real else 0 end,
        case when public.wasla_norm(p.name) like (select term from q) || '%' then 0.90::real else 0 end,
        case when public.wasla_norm(p.name) like '%' || (select term from q) || '%' then 0.80::real else 0 end,
        coalesce((select max(case when public.wasla_norm(k) like '%' || (select term from q) || '%' then 0.70::real else 0 end)
                  from unnest(p.keywords) k), 0),
        (similarity(public.wasla_norm(p.name), (select term from q)) * 0.60)::real
      ) as score
    from public.products p
    where p.active and p.stock > 0 and p.category = p_category
      and (select term from q) <> ''
  )
  select scored.id, scored.score
  from scored
  where scored.score >= 0.30
  order by scored.score desc, scored.id asc
  limit greatest(1, least(coalesce(p_limit, 24), 60));
$f$;

-- Grants: a visitor logs a search, so anon needs insert on the log and read on the synonyms.
grant insert on public.search_queries to anon, authenticated;
grant select on public.search_queries to authenticated;
grant usage, select on sequence public.search_queries_id_seq to anon, authenticated;
grant select on public.category_synonyms to anon, authenticated;
grant execute on function public.wasla_norm(text) to anon, authenticated;
grant execute on function public.wasla_search_products(text, text, int) to anon, authenticated;

-- A keyword hit is a real match, and a typed word longer than the shelf word ("زيتو" -> "زيت")
-- still counts, so the closest-thing note stays for genuine near misses only.
create or replace function public.wasla_search_products(p_category text, p_q text, p_limit int default 24)
returns table (id bigint, score real)
language sql stable as $f$
  with q as (select public.wasla_norm(p_q) as term),
  scored as (
    select p.id,
      greatest(
        case when public.wasla_norm(p.name) = (select term from q) then 1.0::real else 0 end,
        case when public.wasla_norm(p.name) like (select term from q) || '%' then 0.90::real else 0 end,
        case when public.wasla_norm(p.name) like '%' || (select term from q) || '%' then 0.80::real else 0 end,
        case when exists (
          select 1 from regexp_split_to_table(public.wasla_norm(p.name), ' ') w
          where length(w) >= 3 and (select term from q) like w || '%'
        ) then 0.85::real else 0 end,
        coalesce((select max(case when public.wasla_norm(k) like '%' || (select term from q) || '%' then 0.85::real else 0 end)
                  from unnest(p.keywords) k), 0),
        (similarity(public.wasla_norm(p.name), (select term from q)) * 0.60)::real
      ) as score
    from public.products p
    where p.active and p.stock > 0 and p.category = p_category
      and (select term from q) <> ''
  )
  select scored.id, scored.score from scored
  where scored.score >= 0.30
  order by scored.score desc, scored.id asc
  limit greatest(1, least(coalesce(p_limit, 24), 60));
$f$;
