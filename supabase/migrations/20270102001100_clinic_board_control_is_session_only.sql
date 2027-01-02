-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- The board key rides in the URL (/clinic/<slug>?board=<key>), so anyone holding the link could
-- cancel or call tickets. Control now belongs to queueView, which uses the session-based
-- clinic_staff_* functions. The public board keeps only clinic_board (read) and displays the
-- ticket number and state, with no patient name.
revoke execute on function public.clinic_board_call_next(text, uuid, date) from public, anon;
revoke execute on function public.clinic_board_set_status(text, uuid, uuid, text) from public, anon;
