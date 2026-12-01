-- TEST ONLY until the founder approves guest browsing on production.
-- A visitor can read live shelves before signing in; a cart, checkout and order history still need an account.
-- The row policy already limits anon to sellable rows, so the missing piece on TEST is the table privilege.
grant select on public.products to anon;

drop policy if exists products_public_read on public.products;
create policy products_public_read on public.products for select to anon
using (active = true and stock > 0);
