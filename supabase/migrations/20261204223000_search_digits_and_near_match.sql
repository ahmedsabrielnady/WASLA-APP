-- Search that survives the way people actually type: Arabic-Indic digits against Latin ones, one letter off, or a
-- singular against a plural. wasla_norm() now folds ٠١٢ and ۰۱۲ to 012 as well, and the product ranker also scores
-- the closest single word, so "ستانليس" reaches "ستانلس" and "حلة" reaches "حلل".
create or replace function public.wasla_norm(p text) returns text
language sql immutable as $f$
  select btrim(regexp_replace(
    translate(
      translate(lower(coalesce(p, '')), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
      'أإآٱةىؤئکـًٌٍَُِّْ',
      'ااااهيوييك'),
    '\s+', ' ', 'g'))
$f$;

create or replace function public.wasla_search_products(p_category text, p_q text, p_limit int default 24)
returns table (id bigint, score real)
language sql stable as $f$
  with q as (select public.wasla_norm(p_q) as term),
  scored as (
    select p.id,
      greatest(
        case when public.wasla_norm(p.name) = t.term then 1.0::real else 0 end,
        case when public.wasla_norm(p.name) like t.term || '%' then 0.90::real else 0 end,
        case when public.wasla_norm(p.name) like '%' || t.term || '%' then 0.80::real else 0 end,
        case when exists (
          select 1 from regexp_split_to_table(public.wasla_norm(p.name), ' ') w
          where length(w) >= 3 and t.term like w || '%'
        ) then 0.85::real else 0 end,
        coalesce((select max(case when public.wasla_norm(k) like '%' || t.term || '%' then 0.85::real else 0 end)
                  from unnest(p.keywords) k), 0),
        (similarity(public.wasla_norm(p.name), t.term) * 0.60)::real,
        coalesce((
          select max(similarity(w, t.term) * 0.75)
          from regexp_split_to_table(public.wasla_norm(p.name), ' ') w
          where length(w) >= 3
        ), 0)::real
      ) as score
    from public.products p cross join q t
    where p.active and p.stock > 0 and p.category = p_category and t.term <> ''
  )
  select scored.id, scored.score from scored
  where scored.score >= 0.30
  order by scored.score desc, scored.id asc
  limit greatest(1, least(coalesce(p_limit, 24), 60));
$f$;

grant execute on function public.wasla_norm(text) to anon, authenticated;
grant execute on function public.wasla_search_products(text, text, int) to anon, authenticated;
