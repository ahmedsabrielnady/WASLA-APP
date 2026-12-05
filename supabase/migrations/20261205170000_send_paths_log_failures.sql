-- Every send path records what it sent and what it failed to send.
-- Applied to production; TEST has none of these four functions yet.

CREATE OR REPLACE FUNCTION public.customer_notify(p_user uuid, p_text text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_chat text;
begin
  if p_user is null or coalesce(p_text,'') = '' then return 'skip'; end if;
  perform public.customer_bind_channels(p_user);
  select external_id into v_chat from public.customer_channels where user_id = p_user and channel = 'telegram' limit 1;
  if v_chat is null then
    perform public.channel_send_failure('telegram', p_user::text, 'no-channel', 'العميل مش مربوط بأي قناة');
    return 'no-channel';
  end if;
  perform public.telegram_send_to(v_chat, p_text);
  insert into public.intake_messages (channel, external_id, direction, body) values ('telegram', v_chat, 'out', p_text);
  return 'sent';
end $function$

CREATE OR REPLACE FUNCTION public.notify_push_alert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_url text; v_secret text;
begin
  if new.kind <> 'provider_new_order' then return null; end if;
  if not exists (select 1 from public.push_subscriptions where user_id = new.user_id) then return null; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'wasla_push_fn_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'wasla_push_hook' limit 1;
  if v_url is null or v_secret is null then
    perform public.channel_send_failure('push', new.user_id::text, 'missing-push-config', 'إعداد البوش مش موجود في الخزنة');
    return null;
  end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('notification_id', new.id),
    headers := jsonb_build_object('content-type', 'application/json', 'x-wasla-hook', v_secret)
  );
  return null;
exception when others then
  perform public.channel_send_failure('push', new.user_id::text, 'send-error', sqlerrm);
  return null;
end $function$

CREATE OR REPLACE FUNCTION public.telegram_send_buttons(p_chat text, p_text text, p_ref text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_token text; v_id bigint;
begin
  if coalesce(pg_catalog.btrim(p_text), '') = '' or coalesce(pg_catalog.btrim(p_chat), '') = '' then
    perform public.channel_send_failure('telegram', p_chat, 'missing-target', 'شات أو نص فاضي');
    return null;
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then
    perform public.channel_send_failure('telegram', p_chat, 'missing-token', 'توكن البوت مش موجود في الخزنة');
    return null;
  end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object('chat_id', p_chat, 'text', p_text,
      'reply_markup', jsonb_build_object('inline_keyboard', jsonb_build_array(
        jsonb_build_array(jsonb_build_object('text', 'استلمت الطلب', 'callback_data', 'dr:' || p_ref || ':picked_up')),
        jsonb_build_array(jsonb_build_object('text', 'تم التسليم', 'callback_data', 'dr:' || p_ref || ':delivered')),
        jsonb_build_array(jsonb_build_object('text', 'قبضت مبلغ مختلف', 'callback_data', 'dcash:' || p_ref))))),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000) into v_id;
  perform public.channel_send_log('telegram', p_chat, p_ref, v_id);
  return v_id;
exception when others then
  perform public.channel_send_failure('telegram', p_chat, 'send-error', sqlerrm);
  return null;
end $function$

CREATE OR REPLACE FUNCTION public.telegram_send_claim(p_chat text, p_text text, p_ref text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_token text; v_id bigint;
begin
  if coalesce(pg_catalog.btrim(p_text), '') = '' or coalesce(pg_catalog.btrim(p_chat), '') = '' then
    perform public.channel_send_failure('telegram', p_chat, 'missing-target', 'شات أو نص فاضي');
    return null;
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then
    perform public.channel_send_failure('telegram', p_chat, 'missing-token', 'توكن البوت مش موجود في الخزنة');
    return null;
  end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := jsonb_build_object('chat_id', p_chat, 'text', p_text,
      'reply_markup', jsonb_build_object('inline_keyboard', jsonb_build_array(
        jsonb_build_array(jsonb_build_object('text', 'استلمت الطلب', 'callback_data', 'dc:' || p_ref))))),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000) into v_id;
  perform public.channel_send_log('telegram', p_chat, p_ref, v_id);
  return v_id;
exception when others then
  perform public.channel_send_failure('telegram', p_chat, 'send-error', sqlerrm);
  return null;
end $function$


