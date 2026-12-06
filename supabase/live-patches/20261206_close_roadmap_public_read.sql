-- Applied to PROD 2026-12-06 at the founder's request: the build-progress plan is internal.
-- Rows stay (founder reads them through the admin branch of roadmap_authenticated_read); nobody else can.
update public.roadmap_milestones set public_visible = false where public_visible;
drop policy if exists roadmap_public_read on public.roadmap_milestones;
revoke select on public.roadmap_milestones from anon;
