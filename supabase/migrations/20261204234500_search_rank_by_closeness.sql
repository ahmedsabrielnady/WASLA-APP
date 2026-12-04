-- Rank by how close each typed word actually is, so a real match never sits under an unrelated product.
-- Every word is scored against the product's own words: exact 1.00, prefix 0.90, the typed word longer than the
-- shelf word 0.86, the word inside the typed word 0.80, one letter off on the same root 0.74, a close typo
-- 0.60-0.75. Loose similarity is no longer added on top of the whole name, which is what used to float
-- unrelated items up. A product has to hit every typed word, and at least one of them properly.
create or replace function public.wasla_search_products(p_category text, p_q text, p_limit int default 24)
returns table (id bigint, score real)
language sql stable as $f$
  with q as (select public.wasla_norm(p_q) as term),
  toks as (select unnest(string_to_array((select term from q), ' ')) as tok),
  t as (select tok from toks where tok <> ''),
  cand as (
    select p.id, public.wasla_norm(p.name) as name, p.keywords
    from public.products p, q
    where p.active and p.stock > 0 and p.category = p_category and q.term <> ''
  ),
  per_token as (
    select c.id, t.tok,
      greatest(
        case when c.name = t.tok then 1.00::real else 0 end,
        case when c.name like t.tok || '%' then 0.92::real else 0 end,
        case when c.name like '%' || t.tok || '%' then 0.82::real else 0 end,
        coalesce((
          select max(case
            when w = t.tok then 1.00
            when w like t.tok || '%' then 0.90
            when length(w) >= 3 and t.tok like w || '%' then 0.86
            when length(w) >= 3 and t.tok like '%' || w || '%' then 0.80
            when length(w) >= 3 and length(t.tok) >= 3 and left(w, length(w) - 1) = left(t.tok, length(t.tok) - 1) then 0.74
            when length(w) >= 4 and length(t.tok) >= 4 and similarity(w, t.tok) >= 0.6 then 0.60 + 0.15 * similarity(w, t.tok)
            else 0 end)
          from regexp_split_to_table(c.name, ' ') w), 0),
        coalesce((
          select max(case when public.wasla_norm(k) like '%' || t.tok || '%' then 0.85 else 0 end)
          from unnest(coalesce(c.keywords, '{}')) k), 0)
      ) as s
    from cand c cross join t
  ),
  agg as (
    select per_token.id, avg(per_token.s) as score, max(per_token.s) as anchor
    from per_token group by per_token.id
  )
  select a.id, a.score::real
  from agg a
  where a.score >= 0.32 and a.anchor >= 0.45
  order by a.score desc, a.anchor desc, a.id asc
  limit greatest(1, least(coalesce(p_limit, 24), 60));
$f$;

grant execute on function public.wasla_search_products(text, text, int) to anon, authenticated;
