-- Merchant Telegram linking without a human: the merchant taps his own deep link, the bot reads the
-- /start payload and links that chat to his store. Nothing is sent to any chat unless a valid code
-- arrives, so the founder's chat stays quiet.
--
-- Telegram cannot push to us without a public webhook, so the bot is polled from the database once a
-- minute with pg_net: one tick consumes the previous getUpdates answer, links what it carries, then
-- asks for the next batch.

create table if not exists public.telegram_poll_state (
  id int primary key,
  offset_value bigint not null default 0,
  pending_request_id bigint,
  updated_at timestamptz not null default now(),
  constraint telegram_poll_state_single check (id = 1)
);

insert into public.telegram_poll_state (id) values (1) on conflict (id) do nothing;

alter table public.telegram_poll_state enable row level security;
revoke all on public.telegram_poll_state from anon, authenticated;

-- One update from Telegram. Only "/start <code>" does anything; everything else is ignored silently.
create or replace function public.telegram_handle_update(p_update jsonb)
returns text
language plpgsql security definer set search_path to '' as $function$
declare
  v_text text;
  v_chat bigint;
  v_code text;
begin
  if p_update is null then return 'ignored'; end if;
  v_chat := (p_update #>> '{message,chat,id}')::bigint;
  v_text := coalesce(p_update #>> '{message,text}', '');
  if v_chat is null or v_text = '' then return 'ignored'; end if;
  if v_text !~* '^/start(\s|$)' then return 'ignored'; end if;
  v_code := upper(btrim(regexp_replace(v_text, '^/start\s*', '', 'i')));
  if v_code = '' then return 'no-code'; end if;
  if public.telegram_link_chat(v_code, v_chat) then
    perform public.telegram_send_to(v_chat::text, 'تم ربط الشات بمتجرك على وصلة ✅ هتوصلك هنا تنبيهات الطلبات الجديدة.');
    return 'linked';
  end if;
  return 'invalid-code';
end $function$;

-- One tick a minute: read the previous answer, link what it carries, then fire the next getUpdates.
create or replace function public.telegram_poll_tick()
returns text
language plpgsql security definer set search_path to '' as $function$
declare
  v_token text;
  v_state public.telegram_poll_state;
  v_content jsonb;
  v_upd jsonb;
  v_max bigint;
  v_req bigint;
begin
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then return 'no-token'; end if;

  select * into v_state from public.telegram_poll_state where id = 1;
  v_max := v_state.offset_value;

  if v_state.pending_request_id is not null then
    select nullif(content, '')::jsonb into v_content from net._http_response where id = v_state.pending_request_id;
    if v_content is not null and coalesce((v_content->>'ok')::boolean, false) then
      for v_upd in select * from jsonb_array_elements(coalesce(v_content->'result', '[]'::jsonb)) loop
        perform public.telegram_handle_update(v_upd);
        v_max := greatest(coalesce(v_max, 0), coalesce((v_upd->>'update_id')::bigint, 0));
      end loop;
    end if;
    update public.telegram_poll_state
       set offset_value = v_max, pending_request_id = null, updated_at = now()
     where id = 1;
  end if;

  select net.http_get(
    url := 'https://api.telegram.org/bot' || v_token || '/getUpdates?timeout=0&offset=' || coalesce(v_max, 0)::text,
    timeout_milliseconds := 8000
  ) into v_req;

  update public.telegram_poll_state
     set pending_request_id = v_req, updated_at = now()
   where id = 1;

  return 'fired ' || coalesce(v_req::text, '?');
end $function$;

revoke all on function public.telegram_handle_update(jsonb) from public, anon, authenticated;
revoke all on function public.telegram_poll_tick() from public, anon, authenticated;

do $$ begin perform cron.unschedule('telegram-poll'); exception when others then null; end $$;
select cron.schedule('telegram-poll', '* * * * *', $cron$select public.telegram_poll_tick()$cron$);
