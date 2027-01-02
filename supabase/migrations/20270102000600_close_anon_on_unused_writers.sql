-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- Batch 1 of the anon-callable writers: these seven are referenced nowhere in src/, so
-- closing them to anon breaks no app path. authenticated and service_role keep their grants.
revoke execute on function public.admin_set_provider_base_location(uuid, text, double precision, double precision) from public, anon;
revoke execute on function public.provider_set_base_location(text, double precision, double precision) from public, anon;
revoke execute on function public.return_fee_custody_mark_delivered() from public, anon;
revoke execute on function public.return_log(uuid, text, text, text) from public, anon;
revoke execute on function public.return_notify(uuid, uuid) from public, anon;
revoke execute on function public.return_notify_staff(uuid) from public, anon;
revoke execute on function public.return_sweep_overdue() from public, anon;
