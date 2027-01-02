-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- Batch 2 of the anon-callable writers: all thirteen are called from src/ only with a session
-- token, and each one carries a real guard inside (role check, or ownership via auth.uid /
-- return_load_for_merchant). authenticated and service_role keep their grants.
revoke execute on function public.admin_set_loyalty_config(integer, integer, integer, integer) from public, anon;
revoke execute on function public.admin_set_provider_commission(uuid, integer) from public, anon;
revoke execute on function public.merchant_inspect_return(uuid, text) from public, anon;
revoke execute on function public.merchant_mark_return_received(uuid) from public, anon;
revoke execute on function public.merchant_record_return_refund(uuid, integer) from public, anon;
revoke execute on function public.merchant_review_return(uuid, text, text, text, text) from public, anon;
revoke execute on function public.merchant_start_return_review(uuid) from public, anon;
revoke execute on function public.provider_accept_service_order(uuid) from public, anon;
revoke execute on function public.provider_release_service_order(uuid) from public, anon;
revoke execute on function public.staff_issue_fee_custody(uuid, uuid, numeric, text) from public, anon;
revoke execute on function public.staff_record_fee_refund(uuid, numeric, text) from public, anon;
revoke execute on function public.staff_resolve_return(uuid, text, text) from public, anon;
revoke execute on function public.staff_return_fee_custody(uuid, uuid, text) from public, anon;
