-- The support loop closes here. Until now the owner's answer lived in his head: the alert reached his
-- Telegram, the customer's page never heard back. Now the owner replies to that alert inside Telegram,
-- the reply is stored on the ticket, the customer reads it in «رسائلك» and is told in the bell and on
-- their linked Telegram chat.
--
-- support_tickets.alert_request_id: the pg_net request that sent the alert.
-- support_tickets.alert_message_id: the Telegram message id of that alert — the message a reply points at.
-- support_ticket_replies: one row per owner reply, unique on the Telegram update id, so a repeated
--   getUpdates answer can never store the same reply twice.

alter table public.support_tickets add column if not exists alert_request_id bigint;
alter table public.support_tickets add column if not exists alert_message_id bigint;
create index if not exists support_tickets_alert_message on public.support_tickets (alert_message_id);

create table if not exists public.support_ticket_replies (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  author text not null default 'owner',
  telegram_update_id bigint unique,
  created_at timestamptz not null default now()
);
create index if not exists support_ticket_replies_ticket on public.support_ticket_replies (ticket_id, created_at);

alter table public.support_ticket_replies enable row level security;
revoke all on public.support_ticket_replies from anon, authenticated;
grant select on public.support_ticket_replies to authenticated;
drop policy if exists support_ticket_replies_own_read on public.support_ticket_replies;
create policy support_ticket_replies_own_read on public.support_ticket_replies
  for select to authenticated
  using (exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = (select auth.uid())));

-- The alert trigger now remembers which request carried it, so the reply can be matched to the ticket.
create or replace function public.support_tickets_alert_owner() returns trigger
language plpgsql security definer set search_path to ''
as $f$
declare v_req bigint;
begin
  v_req := public.owner_telegram_send(public.support_ticket_alert_text(
    new.ref, new.user_name, new.order_ref, new.category, new.body));
  if v_req is not null then
    update public.support_tickets set alert_request_id = v_req where id = new.id;
  end if;
  return new;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'support-ticket-alert', sqlerrm);
  return new;
end $f$;
revoke all on function public.support_tickets_alert_owner() from public, anon, authenticated;

-- Telegram answers a send with the message id it created. The poller reads that answer here, so a reply
-- to the alert can find its ticket. Rows older than a week are left alone.
create or replace function public.support_ticket_resolve_alerts()
returns integer
language plpgsql security definer set search_path to ''
as $f$
declare r record; v_mid text; v_n integer := 0;
begin
  for r in
    select t.id, t.alert_request_id from public.support_tickets t
     where t.alert_message_id is null and t.alert_request_id is not null
       and t.created_at > now() - interval '7 days'
  loop
    begin
      select nullif(content, '')::jsonb #>> '{result,message_id}' into v_mid
        from net._http_response where id = r.alert_request_id;
      if v_mid is not null and v_mid ~ '^[0-9]+$' then
        update public.support_tickets set alert_message_id = v_mid::bigint where id = r.id;
        v_n := v_n + 1;
      end if;
    exception when others then
      null;
    end;
  end loop;
  return v_n;
end $f$;
revoke all on function public.support_ticket_resolve_alerts() from public, anon, authenticated;

do $$ begin perform cron.unschedule('support-ticket-alert-ids'); exception when others then null; end $$;
select cron.schedule('support-ticket-alert-ids', '* * * * *', $cron$select public.support_ticket_resolve_alerts()$cron$);

-- notifications gains one kind: the customer is told a reply landed.
do $do$
declare v_def text; v_kinds text[]; v_all text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check';
  if v_def is not null then
    v_kinds := array(select distinct m[1] from regexp_matches(v_def, '''([a-z_]+)''', 'g') m);
  else
    v_kinds := array[]::text[];
  end if;
  v_all := array['support_reply'] || v_kinds || array(select distinct kind from public.notifications);
  v_all := array(select distinct unnest(v_all) order by 1);
  if v_def is not null then
    execute 'alter table public.notifications drop constraint notifications_kind_check';
  end if;
  execute format('alter table public.notifications add constraint notifications_kind_check check (kind in (%s))',
                 (select string_agg(quote_literal(k), ',') from unnest(v_all) k));
end $do$;

-- One update from Telegram. "/start <code>" links a chat to a store; a reply inside the owner's chat to
-- a ticket alert answers that ticket. Everything else is ignored silently, and only the owner's chat can
-- answer: any other chat is dropped before it can write anything.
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
  v_ticket public.support_tickets%rowtype;
begin
  if p_update is null then return 'ignored'; end if;
  v_chat := (p_update #>> '{message,chat,id}')::bigint;
  v_text := coalesce(p_update #>> '{message,text}', '');
  if v_chat is null or v_text = '' then return 'ignored'; end if;

  v_reply_to := nullif(p_update #>> '{message,reply_to_message,message_id}', '')::bigint;
  if v_reply_to is not null then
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

revoke all on function public.telegram_handle_update(jsonb) from public, anon, authenticated;
