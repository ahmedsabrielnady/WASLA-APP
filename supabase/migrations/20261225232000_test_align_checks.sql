-- TEST only: two CHECK constraints on TEST reject values TEST's own code writes.
-- 1) custom_requests.status on TEST allowed 5 values; the custom-request lifecycle writes
--    bought / out_for_delivery / delivered / closed / refused too. PROD already allows all 10.
-- 2) order_status_transitions.actor_scope on TEST lacked 'courier'; courier transitions write it.
--    PROD already allows it.
-- Both are aligned to PROD's definition (PROD is the source), so this also removes two drift items.
-- Additive only: no value is removed.

begin;

alter table public.custom_requests drop constraint if exists custom_requests_status;
alter table public.custom_requests add constraint custom_requests_status check (status = any (array[
  'new','quoted','accepted','confirmed','bought','out_for_delivery','delivered','closed','cancelled','refused'
]));

alter table public.order_status_transitions drop constraint if exists order_status_transitions_actor_scope_check;
alter table public.order_status_transitions add constraint order_status_transitions_actor_scope_check
  check (actor_scope = any (array['customer','provider','staff','courier']));

commit;
