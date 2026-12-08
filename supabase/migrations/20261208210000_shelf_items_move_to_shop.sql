-- The household goods (pots, pans, mop, basket, hangers, vacuum) and the sticker rows were stored as
-- market stock, so they sat behind the grocery shelf instead of the تسوق shelf, and the market shelf
-- looked like it had stock in aisles it does not sell. They belong to تسوق.
-- Guarded and idempotent: only rows still on the market shelf with a household or other aisle move.
update public.products
   set category = 'shop'
 where category = 'market'
   and aisle in ('household', 'other');
