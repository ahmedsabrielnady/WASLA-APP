-- A plain message in the owner's chat is not consent to publish it to a customer: the bot chat also
-- carries order alerts and every other notice, so a stray line must never reach a customer. A plain
-- owner message now creates a draft and the bot answers with a preview and inline buttons. Nothing is
-- published until the owner taps «أيوة ابعتها». A Reply on a ticket alert still publishes at once:
-- that gesture already names the ticket and the intent.

create table if not exists public.support_reply_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_chat bigint not null,
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  source_update_id bigint,
  status text not null default 'pending' check (status in ('pending', 'sent', 'cancelled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists support_reply_drafts_pending_idx on public.support_reply_drafts (status, created_at desc);
alter table public.support_reply_drafts enable row level security;
revoke all on public.support_reply_drafts from public, anon, authenticated;

-- sendMessage that can carry an inline keyboard, and answerCallbackQuery so a tap does not spin.
create or replace function public.telegram_send_markup(p_chat text, p_text text, p_markup jsonb)
returns bigint
language plpgsql security definer set search_path to '' as $f$
declare v_token text; v_id bigint; v_body jsonb;
begin
  if coalesce(pg_catalog.btrim(p_text), '') = '' then return null; end if;
  if coalesce(pg_catalog.btrim(p_chat), '') = '' then return null; end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then return null; end if;
  v_body := jsonb_build_object('chat_id', p_chat, 'text', p_text, 'disable_web_page_preview', true);
  if p_markup is not null then v_body := v_body || jsonb_build_object('reply_markup', p_markup); end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body := v_body,
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000
  ) into v_id;
  perform public.channel_send_log('telegram', p_chat, null, v_id);
  return v_id;
exception when others then
  perform public.channel_send_failure('telegram', p_chat, 'send-markup-error', sqlerrm);
  return null;
end $f$;
revoke all on function public.telegram_send_markup(text, text, jsonb) from public, anon, authenticated;

-- the project may already carry this helper with another parameter name
drop function if exists public.telegram_answer_callback(text, text);

create or replace function public.telegram_answer_callback(p_cb text, p_text text)
returns bigint
language plpgsql security definer set search_path to '' as $f$
declare v_token text; v_id bigint;
begin
  if coalesce(pg_catalog.btrim(p_cb), '') = '' then return null; end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1;
  if coalesce(v_token, '') = '' then return null; end if;
  select net.http_post(
    url := 'https://api.telegram.org/bot' || v_token || '/answerCallbackQuery',
    body := jsonb_build_object('callback_query_id', p_cb, 'text', left(coalesce(p_text, ''), 190)),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 5000) into v_id;
  return v_id;
exception when others then return null;
end $f$;
revoke all on function public.telegram_answer_callback(text, text) from public, anon, authenticated;
grant execute on function public.telegram_answer_callback(text, text) to service_role;

-- One update from Telegram. "/start <code>" links a chat to a store; a Reply inside the owner's chat to
-- a ticket alert answers that ticket at once; a plain owner message only ever becomes a draft until the
-- owner taps «أيوة ابعتها»; a button tap publishes or drops it. Everything else is ignored.
create or replace function public.telegram_handle_update(p_update jsonb)
returns text
language plpgsql security definer set search_path to '' as $function$
declare
  v_text text;
  v_chat bigint;
  v_code text;
  v_owner text;
  v_reply_to bigint;
  v_upd bigint;
  v_rows int := 0;
  v_open int := 0;
  v_cb text;
  v_cb_id text;
  v_did uuid;
  v_first_id uuid;
  v_draft public.support_reply_drafts%rowtype;
  v_buttons jsonb := '[]'::jsonb;
  v_ticket public.support_tickets%rowtype;
  r record;
begin
  if p_update is null then return 'ignored'; end if;

  -- A button tap on a preview. Only the owner's chat can confirm, and only a pending draft can be sent.
  v_cb := p_update #>> '{callback_query,data}';
  if v_cb is not null then
    v_chat := (p_update #>> '{callback_query,message,chat,id}')::bigint;
    v_cb_id := p_update #>> '{callback_query,id}';
    select decrypted_secret into v_owner from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
    if v_chat is null or v_owner is null or v_chat::text <> pg_catalog.btrim(v_owner) then return 'ignored'; end if;
    if v_cb ~ '^[rc]:[0-9a-f-]{36}$' then
      select * into v_draft from public.support_reply_drafts
       where id = substring(v_cb from 3)::uuid and owner_chat = v_chat limit 1;
      if not found then
        perform public.telegram_answer_callback(v_cb_id, 'الرسالة دي مش موجودة');
        return 'ignored';
      end if;
      if v_draft.status <> 'pending' then
        perform public.telegram_answer_callback(v_cb_id, 'الرسالة دي اتاخدت قبل كده');
        return 'duplicate';
      end if;
      if left(v_cb, 1) = 'c' then
        update public.support_reply_drafts set status = 'cancelled', decided_at = now()
         where status = 'pending'
           and coalesce(source_update_id, -1) = coalesce(v_draft.source_update_id, -1)
           and owner_chat = v_chat;
        perform public.telegram_answer_callback(v_cb_id, 'تمام، مفيش حاجة اتبعتت');
        return 'callback-cancelled';
      end if;
      -- Only the tap that flips the draft from pending publishes it, so a double tap cannot answer twice.
      update public.support_reply_drafts set status = 'sent', decided_at = now()
       where id = v_draft.id and status = 'pending';
      get diagnostics v_rows = row_count;
      if v_rows = 0 then
        perform public.telegram_answer_callback(v_cb_id, 'الرسالة دي اتاخدت قبل كده');
        return 'duplicate';
      end if;
      select * into v_ticket from public.support_tickets where id = v_draft.ticket_id;
      if not found then
        perform public.telegram_answer_callback(v_cb_id, 'التذكرة مش موجودة');
        return 'ignored';
      end if;
      insert into public.support_ticket_replies (ticket_id, body, author, telegram_update_id)
      values (v_ticket.id, v_draft.body, 'owner', null);
      update public.support_tickets
         set status = 'answered', answered_at = coalesce(answered_at, now())
       where id = v_ticket.id;
      insert into public.notifications (user_id, kind, ref_id, info)
      values (v_ticket.user_id, 'support_reply', v_ticket.id, left(v_ticket.ref, 40));
      begin
        perform public.customer_notify(v_ticket.user_id,
          'رد فريق وصلة على رسالتك ' || coalesce(v_ticket.ref, '') || E'\n' || left(v_draft.body, 3500));
      exception when others then
        null;
      end;
      perform public.telegram_answer_callback(v_cb_id, 'اتبعتت');
      perform public.telegram_send_to(v_chat::text, 'اتبعتت على ' || coalesce(v_ticket.ref, 'التذكرة') || ' ✅');
      return 'callback-sent';
    end if;
    return 'ignored';
  end if;

  v_chat := (p_update #>> '{message,chat,id}')::bigint;
  v_text := coalesce(p_update #>> '{message,text}', '');
  if v_chat is null or v_text = '' then return 'ignored'; end if;
  v_reply_to := nullif(p_update #>> '{message,reply_to_message,message_id}', '')::bigint;

  if v_reply_to is not null then
    -- A Reply names its ticket: that path keeps priority and publishes at once.
    select decrypted_secret into v_owner from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
    if v_owner is null or v_chat::text <> pg_catalog.btrim(v_owner) then return 'ignored'; end if;
    perform public.support_ticket_resolve_alerts();
    select * into v_ticket from public.support_tickets where alert_message_id = v_reply_to limit 1;
    if not found then return 'ignored'; end if;
    v_upd := nullif(p_update ->> 'update_id', '')::bigint;
    insert into public.support_ticket_replies (ticket_id, body, author, telegram_update_id)
    values (v_ticket.id, left(v_text, 4000), 'owner', v_upd)
    on conflict (telegram_update_id) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then return 'duplicate'; end if;
    update public.support_tickets
       set status = 'answered', answered_at = coalesce(answered_at, now())
     where id = v_ticket.id;
    insert into public.notifications (user_id, kind, ref_id, info)
    values (v_ticket.user_id, 'support_reply', v_ticket.id, left(v_ticket.ref, 40));
    begin
      perform public.customer_notify(v_ticket.user_id,
        'رد فريق وصلة على رسالتك ' || coalesce(v_ticket.ref, '') || E'\n' || left(v_text, 3500));
    exception when others then
      null;
    end;
    return 'ticket-reply';
  end if;

  if v_text !~* '^/' then
    -- A plain message never publishes anything: it becomes a draft and the owner gets a preview.
    select decrypted_secret into v_owner from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
    if v_owner is null or v_chat::text <> pg_catalog.btrim(v_owner) then return 'ignored'; end if;
    v_upd := nullif(p_update ->> 'update_id', '')::bigint;
    if v_upd is not null and exists (select 1 from public.support_reply_drafts where source_update_id = v_upd) then
      return 'duplicate';
    end if;
    select count(*) into v_open from public.support_tickets
     where status <> 'closed' and alert_message_id is not null
       and created_at > now() - interval '24 hours';
    if v_open = 0 then return 'ignored'; end if;
    for r in select id, ref from public.support_tickets
              where status <> 'closed' and alert_message_id is not null
                and created_at > now() - interval '24 hours'
              order by created_at desc limit 5 loop
      insert into public.support_reply_drafts (owner_chat, ticket_id, body, source_update_id)
      values (v_chat, r.id, left(v_text, 4000), v_upd)
      returning id into v_did;
      if v_first_id is null then v_first_id := v_did; end if;
      v_buttons := v_buttons || jsonb_build_array(jsonb_build_array(jsonb_build_object(
        'text', case when v_open = 1 then 'أيوة ابعتها' else coalesce(r.ref, 'تذكرة') end,
        'callback_data', 'r:' || v_did)));
    end loop;
    if v_first_id is null then return 'ignored'; end if;
    -- the cancel button belongs to the first draft of this batch and drops them all
    v_buttons := v_buttons || jsonb_build_array(jsonb_build_array(jsonb_build_object(
      'text', case when v_open = 1 then 'لأ' else 'لأ، مفيش حاجة' end,
      'callback_data', 'c:' || v_first_id)));
    select * into v_ticket from public.support_tickets where id = v_first_id;
    perform public.telegram_send_markup(v_chat::text,
      case when v_open = 1
        then 'هترد على ' || coalesce((select t.ref from public.support_reply_drafts d join public.support_tickets t on t.id = d.ticket_id where d.id = v_first_id), 'التذكرة')
             || ' بالكلام ده:' || E'\n«' || left(v_text, 3500) || '»' || E'\n' || E'\n' || 'أبعتها؟'
        else 'فيه أكتر من تذكرة مفتوحة. اختار اللي عايز ترد عليها بالكلام ده:' || E'\n«' || left(v_text, 3500) || '»'
      end,
      jsonb_build_object('inline_keyboard', v_buttons));
    return case when v_open = 1 then 'preview' else 'preview-multi' end;
  end if;

  if v_text !~* '^/start(\s|$)' then return 'ignored'; end if;
  v_code := upper(btrim(regexp_replace(v_text, '^/start\s*', '', 'i')));
  if v_code = '' then return 'no-code'; end if;
  if public.telegram_link_chat(v_code, v_chat) then
    perform public.telegram_send_to(v_chat::text, 'تم ربط الشات بمتجرك على وصلة ✅ هتوصلك هنا تنبيهات الطلبات الجديدة.');
    return 'linked';
  end if;
  return 'invalid-code';
end $function$;
