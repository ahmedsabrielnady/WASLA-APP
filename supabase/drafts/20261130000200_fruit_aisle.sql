-- wasla-test ONLY. Draft. Adds the fruit aisle (فاكهة) and the vegetables label (خضار); the old 'خضار وفاكهة' text still maps to produce.
create or replace function public.product_aisle_code(p text) returns text language sql immutable set search_path = '' as $$
  select case pg_catalog.lower(pg_catalog.btrim(coalesce(p,'')))
    when 'dairy' then 'dairy' when 'ألبان' then 'dairy' when 'ألبان وأجبان' then 'dairy'
    when 'grains' then 'grains' when 'أرز ومكرونة' then 'grains' when 'حبوب' then 'grains' when 'بقوليات' then 'grains'
    when 'oils' then 'oils' when 'زيوت وسمن' then 'oils'
    when 'canned' then 'canned' when 'معلبات' then 'canned'
    when 'drinks' then 'drinks' when 'مشروبات' then 'drinks'
    when 'snacks' then 'snacks' when 'سناكس وحلويات' then 'snacks'
    when 'produce' then 'produce' when 'خضار وفاكهة' then 'produce' when 'خضار' then 'produce'
    when 'fruit' then 'fruit' when 'فاكهة' then 'fruit' when 'فواكه' then 'fruit'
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
