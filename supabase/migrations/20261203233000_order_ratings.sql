-- One-tap rating after delivery, stored per order line so the average can show on the product
-- and on the merchant. A customer rates the whole delivered batch in one tap; the same stars go
-- on every line of that batch.

create table if not exists public.order_ratings (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  customer_id uuid not null references auth.users(id) on delete cascade,
  provider_id uuid not null,
  product_id int,
  stars smallint not null check (stars between 1 and 5),
  comment text check (char_length(comment) <= 300),
  created_at timestamptz not null default now()
);

create index if not exists order_ratings_provider_idx on public.order_ratings (provider_id);
create index if not exists order_ratings_product_idx on public.order_ratings (product_id);
create index if not exists order_ratings_customer_idx on public.order_ratings (customer_id);

alter table public.order_ratings enable row level security;

drop policy if exists order_ratings_own_read on public.order_ratings;
create policy order_ratings_own_read on public.order_ratings for select to authenticated
using (customer_id = (select auth.uid()));

-- No direct writes: every rating goes through the function, which checks the order is the
-- caller's and is actually delivered.
revoke insert, update, delete on public.order_ratings from anon, authenticated;
grant select on public.order_ratings to authenticated;

create or replace function public.rate_orders(p_orders uuid[], p_stars int, p_comment text default null)
returns int
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid;
  v_o public.orders%rowtype;
  v_n int := 0;
begin
  if v_uid is null then
    raise exception 'سجل الدخول الأول' using errcode = '28000';
  end if;
  if p_stars is null or p_stars < 1 or p_stars > 5 then
    raise exception 'التقييم من ١ لـ ٥ نجوم' using errcode = '22023';
  end if;
  if p_orders is null or array_length(p_orders, 1) is null or array_length(p_orders, 1) > 20 then
    raise exception 'الطلب غير صالح' using errcode = '22023';
  end if;
  foreach v_id in array p_orders loop
    select * into v_o from public.orders where id = v_id and customer_id = v_uid;
    if not found then
      raise exception 'الطلب غير موجود' using errcode = 'P0002';
    end if;
    if v_o.status not in ('delivered', 'done') then
      raise exception 'التقييم بيتفتح بعد التسليم بس' using errcode = '42501';
    end if;
    insert into public.order_ratings (order_id, customer_id, provider_id, product_id, stars, comment)
    values (v_o.id, v_uid, v_o.provider_id, v_o.product_id, p_stars, nullif(btrim(coalesce(p_comment, '')), ''))
    on conflict (order_id) do update
      set stars = excluded.stars,
          comment = excluded.comment,
          created_at = now();
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$fn$;

revoke execute on function public.rate_orders(uuid[], int, text) from public, anon;
grant execute on function public.rate_orders(uuid[], int, text) to authenticated;

-- The average a visitor sees on a product card and on a merchant header. Public, no names.
create or replace view public.rating_stats as
select provider_id,
       product_id,
       round(avg(stars)::numeric, 1) as avg_stars,
       count(*)::int as ratings
  from public.order_ratings
 group by provider_id, product_id;

grant select on public.rating_stats to anon, authenticated;
