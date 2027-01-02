-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- Batch 3: orders_auto_dispatch (a trigger, never an RPC) and whatsapp_prune_codes (unreferenced).
-- Batch 4: the four custom_request_* staff functions and six customer_* return functions.
-- Every one of them already carries a real guard (custom_request_staff_ok / return_load_for_customer);
-- only the redundant PUBLIC and anon EXECUTE grants were removed. Behaviour for real users is unchanged.
revoke execute on function public.orders_auto_dispatch() from public, anon;
revoke execute on function public.whatsapp_prune_codes() from public, anon;
revoke execute on function public.custom_request_bought(uuid, integer) from public, anon;
revoke execute on function public.custom_request_close(uuid, text) from public, anon;
revoke execute on function public.custom_request_delivered(uuid, integer) from public, anon;
revoke execute on function public.custom_request_dispatch(uuid, text) from public, anon;
revoke execute on function public.customer_attach_return_photos(uuid, text[]) from public, anon;
revoke execute on function public.customer_cancel_return(uuid) from public, anon;
revoke execute on function public.customer_confirm_fee_refund(uuid, boolean, text) from public, anon;
revoke execute on function public.customer_confirm_return_refund(uuid, boolean, text) from public, anon;
revoke execute on function public.customer_dispute_return(uuid, text) from public, anon;
revoke execute on function public.customer_flag_return_other_amount(uuid, text) from public, anon;
