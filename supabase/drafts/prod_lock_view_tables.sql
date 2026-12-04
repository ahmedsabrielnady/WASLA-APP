-- DRAFT, not applied to PROD. Every function that reads these tables is security definer, owned by the table owner,
-- so they keep working. Only direct table access from the API is removed.
alter table public.view_daily enable row level security;
alter table public.view_session_hits enable row level security;
alter table public.view_settings enable row level security;
revoke all on public.view_daily, public.view_session_hits, public.view_settings from anon, authenticated;
