-- The owner asked for anything priced over 10 EGP to come off the shelf. This is a hide, not a delete:
-- the rows stay, so each product can come back when its price or its seller is sorted.
-- Guarded and idempotent: only rows that are still visible and priced above 10 are touched.
-- 12 rows on production: the 10 household goods (95 to 1450) and the 2 cleaning products (38 and 55).
update public.products
   set active = false
 where active is not false
   and coalesce(discount_price_egp, price_egp) > 10;
