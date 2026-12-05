-- Delta applied to PROD after 20261205060000, kept here so the repository matches the database.
-- 1) The number a courier calls is shared from the Telegram account itself, not typed.
-- 2) The poller advanced its offset to the update it just handled, so every message was handled
--    twice (the customer got the same reply again on the next tick). It now advances past it.

alter table public.custom_requests add column if not exists phone_verified boolean not null default false;

-- channel_ask_phone: the one place a chat channel asks for a number. Telegram gets a reply keyboard
-- with request_contact; any other channel just gets the text.
create or replace function public.channel_ask_phone(p_channel text, p_external text, p_text text)
returns void language plpgsql security definer set search_path to '' as $function$
declare v_token text; v_id bigint;
begin
  insert into public.intake_messages (channel, external_id, direction, body) values (p_channel, p_external, 'out', p_text);
  if p_channel <> 'telegram' then perform public.channel_send(p_channel, p_external, p_text); return; end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then return; end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object('chat_id', p_external, 'text', p_text,
      'reply_markup', jsonb_build_object('keyboard', jsonb_build_array(jsonb_build_array(
        jsonb_build_object('text', 'شارك رقمي', 'request_contact', true))),
        'resize_keyboard', true, 'one_time_keyboard', true)),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000) into v_id;
end $function$;
revoke all on function public.channel_ask_phone(text, text, text) from public, anon, authenticated;

create or replace function public.channel_clear_keyboard(p_channel text, p_external text, p_text text)
returns void language plpgsql security definer set search_path to '' as $function$
declare v_token text; v_id bigint;
begin
  insert into public.intake_messages (channel, external_id, direction, body) values (p_channel, p_external, 'out', p_text);
  if p_channel <> 'telegram' then perform public.channel_send(p_channel, p_external, p_text); return; end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then return; end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object('chat_id', p_external, 'text', p_text,
      'reply_markup', jsonb_build_object('remove_keyboard', true)),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000) into v_id;
end $function$;
revoke all on function public.channel_clear_keyboard(text, text, text) from public, anon, authenticated;

-- intake_turn: the phone step asks with the share button, stores phone_verified from the session,
-- and clears the keyboard on the confirmation. The full body lives in the database; the change is
-- the phone branch, the insert's phone_verified value, and channel_clear_keyboard on success.
-- intake_telegram_update: a shared contact is accepted only when contact.user_id = sender id.
-- telegram_poll_tick: offset_value = update_id + 1.
