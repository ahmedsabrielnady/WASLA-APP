-- The owner wants no stray English on a customer-facing product name. The clothespins carried a Latin
-- brand («قصافات ستيل Rige») that adds nothing a customer needs, so the brand suffix is dropped and the
-- rest of the name, price, stock, aisle and keywords stay exactly as they are.
-- Guarded and idempotent: it only touches a name that ends in the brand and still starts with the Arabic name.
update public.products
   set name = regexp_replace(name, '\s*Rige\s*$', '')
 where name ~* '\sRige\s*$'
   and name like 'قصافات ستيل%';
