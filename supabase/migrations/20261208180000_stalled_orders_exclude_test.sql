-- OR-C279780F is a test order four days old; it should never have been sitting in the owner's stalled
-- queue. Cancelled here as a test order. The console leaves test orders out of «طلبات واقفة» by
-- reading orders.is_test, so no function is needed for it.

update public.orders
   set status = 'cancelled', updated_at = now()
 where ref = 'OR-C279780F'
   and is_test
   and status = 'new';
