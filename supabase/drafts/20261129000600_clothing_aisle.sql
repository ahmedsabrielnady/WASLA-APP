-- wasla-test ONLY. Adds the clothing aisle to product_aisle_code. Sizes and colours use products.options.
-- Applied on TEST 2026-11-29. Previous definition is the same function without the 'clothing'/'ملابس' lines.
create or replace function public.product_aisle_code(p text) returns text language sql immutable set search_path = '' as $$
  select case pg_catalog.lower(pg_catalog.btrim(coalesce(p,'')))
    when 'dairy' then 'dairy' when 'ألبان' then 'dairy' when 'ألبان وأجبان' then 'dairy'
    when 'grains' then 'grains' when 'أرز ومكرونة' then 'grains' when 'حبوب' then 'grains' when 'بقوليات' then 'grains'
    when 'oils' then 'oils' when 'زيوت وسمن' then 'oils'
    when 'canned' then 'canned' when 'معلبات' then 'canned'
    when 'drinks' then 'drinks' when 'مشروبات' then 'drinks'
    when 'snacks' then 'snacks' when 'سناكس وحلويات' then 'snacks'
    when 'produce' then 'produce' when 'خضار وفاكهة' then 'produce'
    when 'meat' then 'meat' when 'لحوم ودواجن' then 'meat'
    when 'bakery' then 'bakery' when 'مخبوزات' then 'bakery'
    when 'coffee' then 'coffee' when 'بن وشاي' then 'coffee'
    when 'cleaning' then 'cleaning' when 'منظفات' then 'cleaning'
    when 'personal' then 'personal' when 'عناية شخصية' then 'personal'
    when 'household' then 'household' when 'أدوات منزلية' then 'household'
    when 'baby' then 'baby' when 'مستلزمات أطفال' then 'baby'
    when 'clothing' then 'clothing' when 'ملابس' then 'clothing'
    when 'other' then 'other' when 'أخرى' then 'other' when '' then 'other'
    else null end $$;
