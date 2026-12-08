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

do $do$
declare
  f text;
  sigs text[] := array[
    'public.channel_ask_location(text,text,text)',
    'public.customer_bind_token(text,text)',
    'public.customer_notify(uuid,text)',
    'public.telegram_send_buttons(text,text,text)',
    'public.telegram_send_claim(text,text,text)',
    'public.custom_requests_alert_owner()',
    'public.provider_apply_alert_owner()',
    'public.service_order_reassign_tick()',
    'public.provider_channel_nudge()',
    'public.channel_health_check()',
    'public.channel_sends_reconcile()',
    'public.channel_send_failure(text,text,text,text)',
    'public.channel_send_log(text,text,text,bigint)',
    'public.orders_auto_assign_service()',
    'public.orders_unassigned_alert()',
    'public.courier_chat_collect(bigint,text,integer)',
    'public.courier_chat_status(bigint,text,text)',
    'public.courier_claim_delivery(bigint,text)',
    'public.order_stall_sweep()',
    'public.order_wait_alert_sweep()'
  ];
begin
  foreach f in array sigs loop
    if pg_catalog.to_regprocedure(f) is not null then
      execute pg_catalog.format('revoke all on function %s from public, anon, authenticated', f);
      execute pg_catalog.format('grant execute on function %s to service_role', f);
    end if;
  end loop;
end $do$;
