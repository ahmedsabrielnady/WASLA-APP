-- The owner asked what else the project's default EXECUTE-to-authenticated grant had left open after
-- owner_telegram_send() was closed. This project grants EXECUTE on new public functions to
-- authenticated by default, so anything the app never calls was reachable from a signed-in browser.
--
-- What that meant in practice, all of it fixed here by revoking authenticated/anon/PUBLIC and
-- leaving service_role (the bot, the edge functions and the crons) as the only caller:
--
--   * channel_ask_location, telegram_send_buttons, telegram_send_claim, customer_bind_token,
--     customer_notify — the bot's own helpers. They take a raw Telegram chat id and no caller
--     identity at all, so any signed-in customer could have sent a Telegram message to any chat,
--     including the owner's, or bound a chat to an account.
--   * courier_chat_collect, courier_chat_status, courier_claim_delivery — the courier bot's
--     commands, identified only by the chat id passed in. A signed-in user could act as a courier:
--     claim a delivery, mark it picked up or delivered, record a cash collection.
--   * custom_requests_alert_owner, provider_apply_alert_owner, service_order_reassign_tick,
--     provider_channel_nudge, order_stall_sweep, order_wait_alert_sweep, channel_health_check,
--     channel_sends_reconcile — the sweeps and crons. Nothing to steal, but a signed-in user could
--     have rung the owner's phone on demand or churned the channel tables.
--   * orders_auto_assign_service, orders_unassigned_alert — trigger functions.
--   * channel_send_log, channel_send_failure — the send ledger.
--
-- The admin_/staff_/crm_/courier_my_* functions stay callable from the app because the app calls
-- them and each one checks the caller's own role or courier id inside.
--
-- Written as one statement per function on purpose: scripts/check-grants.mjs reads these files and
-- fails the build when a function a signed-in customer can execute is not an app RPC and not on
-- scripts/grants-allowlist.txt.

revoke all on function public.channel_ask_location(text, text, text) from public, anon, authenticated;
grant execute on function public.channel_ask_location(text, text, text) to service_role;

revoke all on function public.customer_bind_token(text, text) from public, anon, authenticated;
grant execute on function public.customer_bind_token(text, text) to service_role;

revoke all on function public.customer_notify(uuid, text) from public, anon, authenticated;
grant execute on function public.customer_notify(uuid, text) to service_role;

revoke all on function public.telegram_send_buttons(text, text, text) from public, anon, authenticated;
grant execute on function public.telegram_send_buttons(text, text, text) to service_role;

revoke all on function public.telegram_send_claim(text, text, text) from public, anon, authenticated;
grant execute on function public.telegram_send_claim(text, text, text) to service_role;

revoke all on function public.custom_requests_alert_owner() from public, anon, authenticated;
grant execute on function public.custom_requests_alert_owner() to service_role;

revoke all on function public.provider_apply_alert_owner() from public, anon, authenticated;
grant execute on function public.provider_apply_alert_owner() to service_role;

revoke all on function public.service_order_reassign_tick() from public, anon, authenticated;
grant execute on function public.service_order_reassign_tick() to service_role;

revoke all on function public.provider_channel_nudge() from public, anon, authenticated;
grant execute on function public.provider_channel_nudge() to service_role;

revoke all on function public.channel_health_check() from public, anon, authenticated;
grant execute on function public.channel_health_check() to service_role;

revoke all on function public.channel_sends_reconcile() from public, anon, authenticated;
grant execute on function public.channel_sends_reconcile() to service_role;

revoke all on function public.channel_send_failure(text, text, text, text) from public, anon, authenticated;
grant execute on function public.channel_send_failure(text, text, text, text) to service_role;

revoke all on function public.channel_send_log(text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.channel_send_log(text, text, text, bigint) to service_role;

revoke all on function public.orders_auto_assign_service() from public, anon, authenticated;
grant execute on function public.orders_auto_assign_service() to service_role;

revoke all on function public.orders_unassigned_alert() from public, anon, authenticated;
grant execute on function public.orders_unassigned_alert() to service_role;

revoke all on function public.courier_chat_collect(bigint, text, integer) from public, anon, authenticated;
grant execute on function public.courier_chat_collect(bigint, text, integer) to service_role;

revoke all on function public.courier_chat_status(bigint, text, text) from public, anon, authenticated;
grant execute on function public.courier_chat_status(bigint, text, text) to service_role;

revoke all on function public.courier_claim_delivery(bigint, text) from public, anon, authenticated;
grant execute on function public.courier_claim_delivery(bigint, text) to service_role;

revoke all on function public.order_stall_sweep() from public, anon, authenticated;
grant execute on function public.order_stall_sweep() to service_role;

revoke all on function public.order_wait_alert_sweep() from public, anon, authenticated;
grant execute on function public.order_wait_alert_sweep() to service_role;
