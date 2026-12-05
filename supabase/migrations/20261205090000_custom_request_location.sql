-- «اطلب أي حاجة»: location step in the Telegram chat.
-- Applied to PROD (yfgvimcqbtthnrbzbhft) from the dashboard on 2026-12-05; this file records the body.

alter table public.custom_requests add column if not exists lat double precision;
alter table public.custom_requests add column if not exists lng double precision;
alter table public.custom_requests add column if not exists location_source text;
alter table public.custom_requests drop constraint if exists custom_requests_location_source_check;
alter table public.custom_requests add constraint custom_requests_location_source_check
  check (location_source is null or location_source in ('pin', 'typed'));

-- the chat asks for a pin first, with a typed-area fallback on the same keyboard
create or replace function public.channel_ask_location(p_channel text, p_external text, p_text text)
returns void language plpgsql security definer set search_path to ''
as $function$
declare v_token text; v_id bigint;
begin
  insert into public.intake_messages (channel, external_id, direction, body) values (p_channel, p_external, 'out', p_text);
  if p_channel <> 'telegram' then perform public.channel_send(p_channel, p_external, p_text); return; end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then return; end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object('chat_id', p_external, 'text', p_text,
      'reply_markup', jsonb_build_object('keyboard', jsonb_build_array(
        jsonb_build_array(jsonb_build_object('text', 'شارك اللوكيشن', 'request_location', true)),
        jsonb_build_array(jsonb_build_object('text', 'أكتب المنطقة'))),
        'resize_keyboard', true, 'one_time_keyboard', true)),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000) into v_id;
end $function$;

-- intake_sessions.state gains 'location'; intake_turn gains the location step, carries the photo and
-- voice from the draft into the request, sends the share-contact keyboard as its own message, and offers
-- the button after a typed number. intake_telegram_update routes message.location and verifies the phone
-- on an existing request when the customer taps the button after the request exists.
-- custom_request_queue() returns lat, lng, location_source, phone_verified and falls back to the chat
-- customer's contact_phone so the console can show the number and a tappable map link.
