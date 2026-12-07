-- The owner answers tickets from his own chat with the bot. Writing a plain message there instead of
-- a Reply to the alert is the natural thing to do, so a plain owner message answers the one ticket
-- that is waiting. With more than one open ticket the bot asks for a Reply rather than guessing
-- which customer the message was meant for. A Reply still names its ticket and keeps priority.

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
  v_ticket public.support_tickets%rowtype;
begin
  if p_update is null then return 'ignored'; end if;
  v_chat := (p_update #>> '{message,chat,id}')::bigint;
  v_text := coalesce(p_update #>> '{message,text}', '');
  if v_chat is null or v_text = '' then return 'ignored'; end if;
  v_reply_to := nullif(p_update #>> '{message,reply_to_message,message_id}', '')::bigint;

  if v_reply_to is not null then
    -- A Reply names its ticket: that path keeps priority over everything else.
    select decrypted_secret into v_owner from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
    if v_owner is null or v_chat::text <> pg_catalog.btrim(v_owner) then return 'ignored'; end if;
    perform public.support_ticket_resolve_alerts();
    select * into v_ticket from public.support_tickets where alert_message_id = v_reply_to limit 1;
    if not found then return 'ignored'; end if;
  elsif v_text !~* '^/' then
    -- A plain message from the owner chat answers the single ticket that is waiting, if there is one.
    select decrypted_secret into v_owner from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
    if v_owner is null or v_chat::text <> pg_catalog.btrim(v_owner) then return 'ignored'; end if;
    select count(*) into v_open from public.support_tickets
     where status <> 'closed' and alert_message_id is not null
       and created_at > now() - interval '24 hours';
    if v_open = 0 then return 'ignored'; end if;
    if v_open > 1 then
      perform public.telegram_send_to(v_chat::text,
        'فيه أكتر من تذكرة مفتوحة، اعمل Reply على التذكرة اللي عايز ترد عليها.');
      return 'ambiguous';
    end if;
    select * into v_ticket from public.support_tickets
     where status <> 'closed' and alert_message_id is not null
       and created_at > now() - interval '24 hours' limit 1;
  end if;

  if v_ticket.id is not null then
    v_upd := nullif(p_update ->> 'update_id', '')::bigint;
    insert into public.support_ticket_replies (ticket_id, body, author, telegram_update_id)
    values (v_ticket.id, left(v_text, 4000), 'owner', v_upd)
    on conflict (telegram_update_id) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then return 'duplicate'; end if;
    -- A reply on a closed ticket puts it back to answered: the customer asked, the owner answered.
    update public.support_tickets
       set status = 'answered', answered_at = coalesce(answered_at, now())
     where id = v_ticket.id;
    insert into public.notifications (user_id, kind, ref_id, info)
    values (v_ticket.user_id, 'support_reply', v_ticket.id, left(v_ticket.ref, 40));
    begin
      perform public.customer_notify(v_ticket.user_id,
        'رد فريق وصلة على رسالتك ' || coalesce(v_ticket.ref, '') || E'\n' || left(v_text, 3500));
    exception when others then
      null; -- a chat that cannot be reached must never lose the reply we already stored
    end;
    return 'ticket-reply';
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
