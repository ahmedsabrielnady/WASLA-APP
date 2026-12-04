-- Egyptian dialect concepts behind search. A customer types what they say at home: حلة, كوباية, تلاجة, مكنسة.
-- Each of those is one row here pointing at a concept, so search can match the idea instead of the spelling.
-- Adding a word is a data change: insert a row, no code touched.
create table if not exists public.search_concepts (
  term text primary key,
  concept text not null,
  kind text not null default 'dialect'
);
alter table public.search_concepts enable row level security;
drop policy if exists "search_concepts read" on public.search_concepts;
create policy "search_concepts read" on public.search_concepts for select using (true);
grant select on public.search_concepts to anon, authenticated;

with seed(term, concept, kind) as (values
  ('حله','حله','dialect'), ('حلة','حله','dialect'), ('قدر','حله','standard'), ('طنجره','حله','dialect'),
  ('حلة الضغط','حله','dialect'), ('حلل','حله','plural'), ('قدور','حله','plural'),
  ('كوبايه','كوب','dialect'), ('كوب','كوب','standard'), ('مج','كوب','dialect'), ('مجات','كوب','plural'),
  ('اكواب','كوب','plural'), ('كوبايات','كوب','plural'),
  ('تلاجه','تلاجه','dialect'), ('ثلاجه','تلاجه','standard'), ('ثلاجات','تلاجه','plural'),
  ('مكنسه','مكنسه','dialect'), ('مقشه','مكنسه','dialect'), ('مقشة','مكنسه','dialect'), ('مكن','مكنسه','plural'),
  ('طبق','طبق','standard'), ('اطباق','طبق','plural'), ('اطباق العشاء','طبق','plural'),
  ('شوكه','شوكه','dialect'), ('شوك','شوكه','plural'),
  ('معلقه','معلقه','dialect'), ('ملاعق','معلقه','plural'), ('معالق','معلقه','dialect'),
  ('سكينه','سكينه','dialect'), ('سكاكين','سكينه','plural'),
  ('صابون','صابون','standard'), ('صابون سايل','صابون','dialect'), ('صابون سائل','صابون','dialect'),
  ('مكرونه','مكرونه','dialect'), ('معكرونه','مكرونه','dialect'), ('مكرونة','مكرونه','dialect'), ('معكرونة','مكرونه','dialect'),
  ('رز','رز','dialect'), ('ارز','رز','standard'), ('أرز','رز','standard'),
  ('سكر','سكر','standard'),
  ('زيت','زيت','standard'), ('زيوت','زيت','plural'),
  ('شاي','شاي','standard'), ('شاى','شاي','variant'),
  ('لبن','لبن','dialect'), ('حليب','لبن','standard'), ('البان','لبن','plural'),
  ('بيض','بيض','standard'), ('بيضه','بيض','dialect'),
  ('ميه','ميه','dialect'), ('مياه','ميه','standard'), ('مية','ميه','dialect'), ('مياه معدنيه','ميه','dialect'),
  ('شنطه','شنطه','dialect'), ('شنطة','شنطه','dialect'), ('حقيبه','شنطه','standard'), ('شنط','شنطه','plural'),
  ('بطانيه','بطانيه','dialect'), ('بطانية','بطانيه','dialect'), ('حرام','بطانيه','dialect'), ('بطانيات','بطانيه','plural'),
  ('ملايه','ملايه','dialect'), ('ملاية','ملايه','dialect'), ('شرشف','ملايه','standard'), ('ملاءات','ملايه','plural'),
  ('مخده','مخده','dialect'), ('مخدة','مخده','dialect'), ('وساده','مخده','standard'), ('مخدات','مخده','plural'),
  ('فوطه','فوطه','dialect'), ('فوطة','فوطه','dialect'), ('منشفه','فوطه','standard'), ('فوط','فوطه','plural'),
  ('منظفات','منظفات','category'), ('تنظيف','منظفات','category'), ('صابون غسيل','منظفات','category'),
  ('بقاله','بقاله','category'), ('بقالة','بقاله','category'), ('سوبر ماركت','بقاله','category'),
  ('فاكهه','فاكهه','category'), ('فاكهة','فاكهه','category'),
  ('خضار','خضار','category'), ('خضره','خضار','dialect'),
  ('لحوم','لحوم','category'), ('فراخ','لحوم','dialect'), ('دواجن','لحوم','standard'), ('لحمه','لحوم','dialect'),
  ('ادوات منزليه','ادوات منزليه','category'), ('مطبخ','ادوات منزليه','category'), ('ادوات المطبخ','ادوات منزليه','category')
),
norm as (
  -- terms are stored the way search normalises a typed word, so a row here is a row that can actually match
  select distinct on (public.wasla_norm(term)) public.wasla_norm(term) as term, concept, kind
  from seed where public.wasla_norm(term) <> ''
  order by public.wasla_norm(term)
)
insert into public.search_concepts (term, concept, kind)
select term, concept, kind from norm
on conflict (term) do update set concept = excluded.concept, kind = excluded.kind;

-- Same ranking shape as before, plus the concept layer on top: a product that carries the concept the customer
-- asked for always sits above a product that merely looks like the word.
create or replace function public.wasla_search_products(p_category text, p_q text, p_limit int default 24)
returns table (id bigint, score real)
language sql stable as $f$
  with q as (select public.wasla_norm(p_q) as term),
  toks as (select unnest(string_to_array((select term from q), ' ')) as tok),
  t as (
    select tk.tok, (select sc.concept from public.search_concepts sc where sc.term = tk.tok limit 1) as concept
    from toks tk where tk.tok <> ''
  ),
  cand as (
    select p.id, public.wasla_norm(p.name) as name, public.wasla_norm(p.category) as cat, p.keywords
    from public.products p, q
    where p.active and p.stock > 0 and p.category = p_category and q.term <> ''
  ),
  per_token as (
    select c.id, t.tok, t.concept,
      greatest(
        case when t.concept is not null and exists (
          select 1 from regexp_split_to_table(c.name || ' ' || c.cat, ' ') w
          join public.search_concepts sc on sc.term = w
          where sc.concept = t.concept
        ) then 1.00::real else 0 end,
        case when c.name = t.tok then 1.00::real else 0 end,
        case when c.name like t.tok || '%' then 0.92::real else 0 end,
        case when length(t.tok) >= 3 and c.name like '%' || t.tok || '%' then 0.82::real else 0 end,
        coalesce((
          select max(case
            when w = t.tok then 1.00
            when w like t.tok || '%' then 0.90
            when length(w) >= 3 and t.tok like w || '%' then 0.86
            when length(w) >= 3 and length(t.tok) >= 3 and t.tok like '%' || w || '%' then 0.80
            when length(w) >= 3 and length(t.tok) >= 3 and left(w, length(w) - 1) = left(t.tok, length(t.tok) - 1) then 0.74
            when length(w) >= 4 and length(t.tok) >= 4 and similarity(w, t.tok) >= 0.6 then 0.60 + 0.15 * similarity(w, t.tok)
            else 0 end)
          from regexp_split_to_table(c.name || ' ' || c.cat, ' ') w), 0),
        coalesce((
          select max(case when public.wasla_norm(k) like '%' || t.tok || '%' then 0.85 else 0 end)
          from unnest(coalesce(c.keywords, '{}')) k), 0)
      ) as s
    from cand c cross join t
  ),
  agg as (
    select per_token.id,
           avg(per_token.s) as score,
           max(per_token.s) as anchor,
           max(case when per_token.concept is not null and per_token.s >= 1.0 then 1 else 0 end) as concept_hit
    from per_token group by per_token.id
  )
  select a.id, a.score::real
  from agg a
  where a.score >= 0.32 and a.anchor >= 0.45
  order by a.concept_hit desc, a.score desc, a.anchor desc, a.id asc
  limit greatest(1, least(coalesce(p_limit, 24), 60));
$f$;

grant execute on function public.wasla_search_products(text, text, int) to anon, authenticated;
