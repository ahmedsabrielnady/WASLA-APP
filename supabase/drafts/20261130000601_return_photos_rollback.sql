-- Rollback for 20261130000600 (TEST). Keeps return_requests and return_events rows. Photo objects must be removed from the bucket first (storage API).
drop policy if exists return_photos_insert on storage.objects;
drop policy if exists return_photos_read on storage.objects;
drop policy if exists return_photos_delete on storage.objects;
drop function if exists public.customer_flag_return_other_amount(uuid, text), public.customer_attach_return_photos(uuid, text[]), public.return_photo_upload_ok(text), public.return_photo_readable(text);
alter table public.return_requests drop constraint if exists return_photo_count;
alter table public.return_requests drop column if exists photo_paths;
-- then re-run the list_returns() definition from 20261130000500_returns.sql
