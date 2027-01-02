-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- Batch 5: ten more writer functions that are called from src/ only with a session token and
-- carry their own guard. request_teacher is deliberately left open: the client calls it with
-- token: null because a visitor who is not signed in uses it, so it needs a rate limit instead.
revoke execute on function public.confirm_order_receipt(uuid) from public, anon;
revoke execute on function public.custom_request_cancel(uuid) from public, anon;
revoke execute on function public.custom_request_confirm(uuid) from public, anon;
revoke execute on function public.custom_request_create(text, text[], text, integer, text, text, double precision, double precision) from public, anon;
revoke execute on function public.custom_request_quote(uuid, integer, integer, text) from public, anon;
revoke execute on function public.custom_request_transcript(uuid, text) from public, anon;
revoke execute on function public.customer_channel_token() from public, anon;
revoke execute on function public.customer_confirm_delivery(uuid) from public, anon;
revoke execute on function public.customer_request_return(uuid, integer, text, text) from public, anon;
revoke execute on function public.save_visit_intake(uuid, text, text[], boolean) from public, anon;
