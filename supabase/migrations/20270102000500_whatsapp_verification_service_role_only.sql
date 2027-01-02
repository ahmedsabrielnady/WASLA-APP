-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- whatsapp_issue_code and whatsapp_confirm_code were callable by anon, which made them a
-- verification bypass: issue_code RETURNS the generated code in its JSON response, so any
-- caller could issue a code for any number and immediately confirm it. Nothing in src/,
-- tests/ or supabase/migrations references either function, so no app path depends on them.
-- Both are now service_role only. The flow itself still needs a real sender and must stop
-- returning the code to the caller before it can be used as verification.
revoke execute on function public.whatsapp_issue_code(text) from public, anon, authenticated;
revoke execute on function public.whatsapp_confirm_code(text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_issue_code(text) to service_role;
grant execute on function public.whatsapp_confirm_code(text, text) to service_role;
