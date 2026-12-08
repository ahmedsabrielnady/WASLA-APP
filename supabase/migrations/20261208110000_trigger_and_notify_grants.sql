-- The rest of the default EXECUTE-to-authenticated surface, found by scripts/check-grants.mjs after the
-- bot helpers and courier commands were closed in 20261208090000. Everything here is either a trigger
-- function, a notification sender, a commission/policy reader, or a link builder that carries a
-- merchant's own phone number. The app calls none of them.
--
-- Why it matters rather than being tidy: telegram_send_to() takes a chat id and a text and sends, with
-- no caller identity at all. Any signed-in customer could have messaged any chat, the owner's
-- included. The notify_* functions and notifications_owner_telegram() are the same door one step
-- back: insert a row and a trigger turns it into a Telegram message. The commission functions let a
-- caller read or book money movements.
--
-- Checked before writing this, on PROD: no column default, no RLS policy, no view and no index
-- expression references any of these functions, so nothing a customer's own insert depends on is
-- being taken away. Their only callers are triggers and other SECURITY DEFINER functions, which run
-- as the owner.
--
-- Each block is guarded by to_regprocedure because the test project has drifted in the past and a
-- missing function there must not stop the rest of the file from applying.
--
-- The pure text and number helpers that stay reachable on purpose are in scripts/grants-allowlist.txt.

do $do$
begin
  if pg_catalog.to_regprocedure('public.accrue_platform_commission()') is not null then
    execute $sql$revoke all on function public.accrue_platform_commission() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.accrue_platform_commission() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.accrue_platform_commission_core(uuid, jsonb, timestamptz)') is not null then
    execute $sql$revoke all on function public.accrue_platform_commission_core(uuid, jsonb, timestamptz) from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.accrue_platform_commission_core(uuid, jsonb, timestamptz) to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.commission_book_order(uuid)') is not null then
    execute $sql$revoke all on function public.commission_book_order(uuid) from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.commission_book_order(uuid) to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.commission_sync_on_order()') is not null then
    execute $sql$revoke all on function public.commission_sync_on_order() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.commission_sync_on_order() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.commission_rate_bp()') is not null then
    execute $sql$revoke all on function public.commission_rate_bp() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.commission_rate_bp() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.platform_commission_policy()') is not null then
    execute $sql$revoke all on function public.platform_commission_policy() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.platform_commission_policy() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.provider_commission_bp(uuid)') is not null then
    execute $sql$revoke all on function public.provider_commission_bp(uuid) from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.provider_commission_bp(uuid) to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.custom_request_notify_customer()') is not null then
    execute $sql$revoke all on function public.custom_request_notify_customer() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.custom_request_notify_customer() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.guard_provider_approval_needs_telegram()') is not null then
    execute $sql$revoke all on function public.guard_provider_approval_needs_telegram() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.guard_provider_approval_needs_telegram() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.handle_new_user()') is not null then
    execute $sql$revoke all on function public.handle_new_user() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.handle_new_user() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.notifications_owner_telegram()') is not null then
    execute $sql$revoke all on function public.notifications_owner_telegram() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.notifications_owner_telegram() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.notifications_cap_info()') is not null then
    execute $sql$revoke all on function public.notifications_cap_info() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.notifications_cap_info() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.notify_admins_provider_event()') is not null then
    execute $sql$revoke all on function public.notify_admins_provider_event() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.notify_admins_provider_event() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.notify_custom_request_status()') is not null then
    execute $sql$revoke all on function public.notify_custom_request_status() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.notify_custom_request_status() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.notify_delivery_dispatch()') is not null then
    execute $sql$revoke all on function public.notify_delivery_dispatch() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.notify_delivery_dispatch() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.notify_provider_new_order()') is not null then
    execute $sql$revoke all on function public.notify_provider_new_order() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.notify_provider_new_order() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.notify_push_alert()') is not null then
    execute $sql$revoke all on function public.notify_push_alert() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.notify_push_alert() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.notify_telegram_alert()') is not null then
    execute $sql$revoke all on function public.notify_telegram_alert() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.notify_telegram_alert() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.orders_payment_record()') is not null then
    execute $sql$revoke all on function public.orders_payment_record() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.orders_payment_record() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.orders_set_cancelled_by()') is not null then
    execute $sql$revoke all on function public.orders_set_cancelled_by() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.orders_set_cancelled_by() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.providers_set_store_slug()') is not null then
    execute $sql$revoke all on function public.providers_set_store_slug() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.providers_set_store_slug() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.providers_stamp_approved_at()') is not null then
    execute $sql$revoke all on function public.providers_stamp_approved_at() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.providers_stamp_approved_at() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.purge_expired_locations()') is not null then
    execute $sql$revoke all on function public.purge_expired_locations() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.purge_expired_locations() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.support_ticket_set_status(text, text)') is not null then
    execute $sql$revoke all on function public.support_ticket_set_status(text, text) from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.support_ticket_set_status(text, text) to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.sync_profile_email()') is not null then
    execute $sql$revoke all on function public.sync_profile_email() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.sync_profile_email() to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.telegram_handle_update(jsonb)') is not null then
    execute $sql$revoke all on function public.telegram_handle_update(jsonb) from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.telegram_handle_update(jsonb) to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.telegram_send_to(text, text)') is not null then
    execute $sql$revoke all on function public.telegram_send_to(text, text) from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.telegram_send_to(text, text) to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.provider_whatsapp_link(uuid, text)') is not null then
    execute $sql$revoke all on function public.provider_whatsapp_link(uuid, text) from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.provider_whatsapp_link(uuid, text) to service_role$sql$;
  end if;
end $do$;

do $do$
begin
  if pg_catalog.to_regprocedure('public.provider_store_link()') is not null then
    execute $sql$revoke all on function public.provider_store_link() from public, anon, authenticated$sql$;
    execute $sql$grant execute on function public.provider_store_link() to service_role$sql$;
  end if;
end $do$;
