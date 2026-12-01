-- Rollback for 20261130000700 (TEST). Re-run return_sweep_overdue() and list_returns() from the earlier drafts afterwards.
delete from public.app_settings where key in ('returns_alert_days','returns_alert_defect_days');
alter table public.return_requests drop column if exists internal_alert_at;
