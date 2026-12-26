-- Self-publishing providers (Ahmed, 26 Dec: «النشر الذاتي للمزوّدين»).
--
-- A tradesman, a shop or a teacher puts his own listing up: he signs up on /join, links his Telegram,
-- and his card is live in his section at once with a «جديد» badge. The founder is told on Telegram the
-- moment it goes live, with two buttons: «✅ موافق» keeps it, «🗑 شيل» takes it down without opening the
-- admin panel. Clinics and doctors are untouched: a doctor still waits for the founder's yes, because a
-- clinic is a health provider and its fee and week are the founder's to set.
--
-- The gate is the Telegram link, not an SMS: linking the bot proves the number belongs to someone who
-- can receive the order alerts, and it is the same link the order flow already needs. An account with
-- no link stays exactly where it is today — pending, and the founder can still approve it by hand from
-- the console, phone number or no phone number.
--
-- What self-publishing cannot do: publish a clinic, publish a test account, or come back after the
-- founder has taken it down. hidden_at is his "no", and nothing in this file clears it.

alter table public.providers add column if not exists self_published boolean not null default false;
alter table public.providers add column if not exists self_published_at timestamptz;
alter table public.providers add column if not exists hidden_at timestamptz;
alter table public.providers add column if not exists hidden_by text;

alter table public.providers drop constraint if exists providers_hidden_by_check;
alter table public.providers add constraint providers_hidden_by_check
  check (hidden_by is null or hidden_by in ('owner_telegram', 'admin'));

-- The sections that publish themselves. A courier and a doctor do not: the first is dispatched by the
-- platform, the second is a health provider.
create or replace function public.provider_self_publish_kind(p_kind text)
returns boolean
language sql immutable set search_path to '' as $f$
  select coalesce(p_kind, '') in ('technician', 'merchant', 'teacher')
$f$;

-- The sector a self-published card belongs to, in the words the sector pages use.
create or replace function public.provider_sector_of(p_kind text)
returns text
language sql immutable set search_path to '' as $f$
  select case coalesce(p_kind, '')
           when 'technician' then 'maintenance'
           when 'merchant' then 'market'
           when 'teacher' then 'education'
           when 'doctor' then 'clinic'
           when 'courier' then 'delivery'
           else null
         end
$f$;

-- Both helpers are read by the functions below, never by a browser.
revoke all on function public.provider_self_publish_kind(text) from public, anon, authenticated;
revoke all on function public.provider_sector_of(text) from public, anon, authenticated;
grant execute on function public.provider_self_publish_kind(text) to service_role;
grant execute on function public.provider_sector_of(text) to service_role;

-- The public page the founder's alert points at. A shop has a store page, a teacher has his own page,
-- a tradesman has his section.
create or replace function public.provider_public_link(p_provider uuid)
returns text
language sql stable security definer set search_path to '' as $f$
  select case p.kind
           when 'merchant' then 'https://wasla-prod.pages.dev/?store=' || coalesce(p.store_slug, '')
           when 'teacher' then 'https://wasla-prod.pages.dev/t/' || coalesce(p.slug, '')
           else 'https://wasla-prod.pages.dev/sector/' || coalesce(public.provider_sector_of(p.kind), '')
         end
    from public.providers p
   where p.id = p_provider
$f$;

revoke all on function public.provider_public_link(uuid) from public, anon, authenticated;

-- Publish: the one place that decides a self-published listing is allowed to be public.
-- Returns true only on the transition from not-public to public, so the caller announces once.
create or replace function public.provider_self_publish(p_provider uuid)
returns boolean
language plpgsql security definer set search_path to '' as $f$
declare
  v public.providers%rowtype;
  v_chat bigint;
begin
  select * into v from public.providers where id = p_provider;
  if not found then return false; end if;
  if not public.provider_self_publish_kind(v.kind) then return false; end if;
  if coalesce(v.is_test, false) then return false; end if;
  if v.hidden_at is not null then return false; end if;
  if coalesce(v.approved, false) and coalesce(v.self_published, false) then return false; end if;

  select t.chat_id into v_chat
    from public.provider_telegram t
   where t.user_id = v.user_id and t.chat_id is not null;
  if v_chat is null then return false; end if;

  update public.providers
     set approved = true,
         active = true,
         self_published = true,
         self_published_at = coalesce(self_published_at, now())
   where id = v.id and hidden_at is null;

  return found;
end $f$;

revoke all on function public.provider_self_publish(uuid) from public, anon, authenticated;

-- The alert the founder reads. Built in one place so the text and the buttons can be printed and
-- checked before anything is sent.
create or replace function public.provider_self_publish_notice(p_provider uuid)
returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
declare
  v public.providers%rowtype;
  v_phone text;
  v_linked boolean;
  v_kind_ar text;
  v_sector_ar text;
begin
  select * into v from public.providers where id = p_provider;
  if not found then return null; end if;

  select c.phone into v_phone from public.provider_contacts c where c.provider_id = v.id;
  select exists (select 1 from public.provider_telegram t
                  where t.user_id = v.user_id and t.chat_id is not null) into v_linked;

  v_kind_ar := case v.kind
                 when 'technician' then 'صنايعي'
                 when 'merchant' then 'تاجر (محل)'
                 when 'teacher' then 'مدرس'
                 when 'doctor' then 'طبيب'
                 when 'courier' then 'مندوب'
                 else coalesce(v.kind, 'مقدم خدمة')
               end;
  v_sector_ar := case public.provider_sector_of(v.kind)
                   when 'maintenance' then 'الصيانة المنزلية'
                   when 'market' then 'سوبر ماركت'
                   when 'education' then 'التعليم'
                   when 'clinic' then 'العيادات'
                   when 'delivery' then 'التوصيل'
                   else coalesce(public.provider_sector_of(v.kind), '')
                 end;

  return jsonb_build_object(
    'text',
      'مزوّد جديد نشر إعلانه على وصلة' || E'\n'
      || 'الاسم: ' || coalesce(v.display_name, '') || E'\n'
      || 'القسم: ' || v_sector_ar || ' — ' || v_kind_ar
      || case when coalesce(v.specialty, '') <> '' then ' (' || v.specialty || ')' else '' end || E'\n'
      || 'المنطقة: ' || coalesce(nullif(v.area, ''), 'مش مكتوبة') || E'\n'
      || 'التليفون: ' || coalesce(v_phone, 'مش مسجل') || E'\n'
      || 'الصفحة: ' || public.provider_public_link(v.id) || E'\n'
      || case when v_linked then 'مربوط تيليجرام ✓ — إعلانه ظاهر للعملاء من دلوقتي.'
              else 'مش مربوط تيليجرام — الإعلان مش ظاهر.' end,
    'markup', jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
      jsonb_build_object('text', '✅ موافق', 'callback_data', 'pv:ok:' || v.id::text),
      jsonb_build_object('text', '🗑 شيل', 'callback_data', 'pv:hide:' || v.id::text)
    )))
  );
end $f$;

revoke all on function public.provider_self_publish_notice(uuid) from public, anon, authenticated;

-- owner_telegram_send() queues at night, and a queued body loses its buttons. The queue keeps the
-- markup now, and the flush sends a row that carries buttons on its own, with them.
alter table public.owner_alert_queue add column if not exists markup jsonb;

create or replace function public.owner_telegram_send_markup(p_text text, p_markup jsonb)
returns bigint
language plpgsql security definer set search_path to '' as $function$
declare v_chat text;
begin
  if pg_catalog.btrim(coalesce(p_text, '')) = '' then return null; end if;
  if public.owner_quiet_hours() then
    insert into public.owner_alert_queue (body, markup) values (p_text, p_markup);
    return null;
  end if;
  select decrypted_secret into v_chat from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
  if coalesce(v_chat, '') = '' then
    perform public.channel_send_failure('telegram', 'owner', 'missing-chat', 'شات المالك مش موجود في الخزنة');
    return null;
  end if;
  return public.telegram_send_markup(pg_catalog.btrim(v_chat), p_text, p_markup);
end $function$;

revoke all on function public.owner_telegram_send_markup(text, jsonb) from public, anon, authenticated;
grant execute on function public.owner_telegram_send_markup(text, jsonb) to service_role;

-- The morning flush keeps the buttons of the rows that carry them: a listing that went up at 2am still
-- arrives with «✅ موافق» and «🗑 شيل» under it, not as a line inside the night's batch.
create or replace function public.owner_alert_flush()
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  r record;
  v_batch text := '';
  v_ids bigint[] := '{}';
  v_sent int := 0;
  v_msgs int := 0;
  v_text text;
  v_chat text;
begin
  if public.owner_quiet_hours() then
    return jsonb_build_object('sent', 0, 'queued', (select count(*) from public.owner_alert_queue), 'reason', 'quiet-hours');
  end if;

  select decrypted_secret into v_chat from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;

  for r in select id, body, markup from public.owner_alert_queue where markup is not null order by id loop
    if coalesce(v_chat, '') = '' then
      return jsonb_build_object('sent', v_sent, 'messages', v_msgs,
                                'queued', (select count(*) from public.owner_alert_queue), 'error', 'missing-chat');
    end if;
    if public.telegram_send_markup(pg_catalog.btrim(v_chat), r.body, r.markup) is null then
      return jsonb_build_object('sent', v_sent, 'messages', v_msgs,
                                'queued', (select count(*) from public.owner_alert_queue), 'error', 'send-failed');
    end if;
    delete from public.owner_alert_queue where id = r.id;
    v_sent := v_sent + 1;
    v_msgs := v_msgs + 1;
  end loop;

  for r in select id, body from public.owner_alert_queue where markup is null order by id limit 200 loop
    if v_batch <> '' and pg_catalog.length(v_batch) + 2 + pg_catalog.length(r.body) > 3000 then
      v_text := 'تنبيهات الليل (' || coalesce(pg_catalog.array_length(v_ids, 1), 1)::text || ')' || E'\n\n' || v_batch;
      if public.owner_telegram_send_now(v_text) is null then
        return jsonb_build_object('sent', v_sent, 'messages', v_msgs,
                                  'queued', (select count(*) from public.owner_alert_queue), 'error', 'send-failed');
      end if;
      delete from public.owner_alert_queue where id = any(v_ids);
      v_sent := v_sent + coalesce(pg_catalog.array_length(v_ids, 1), 0);
      v_msgs := v_msgs + 1;
      v_batch := '';
      v_ids := '{}';
    end if;
    v_batch := case when v_batch = '' then r.body else v_batch || E'\n\n' || r.body end;
    v_ids := v_ids || r.id;
  end loop;

  if v_batch <> '' then
    v_text := 'تنبيهات الليل (' || coalesce(pg_catalog.array_length(v_ids, 1), 1)::text || ')' || E'\n\n' || v_batch;
    if public.owner_telegram_send_now(v_text) is null then
      return jsonb_build_object('sent', v_sent, 'messages', v_msgs,
                                'queued', (select count(*) from public.owner_alert_queue), 'error', 'send-failed');
    end if;
    delete from public.owner_alert_queue where id = any(v_ids);
    v_sent := v_sent + coalesce(pg_catalog.array_length(v_ids, 1), 0);
    v_msgs := v_msgs + 1;
  end if;

  return jsonb_build_object('sent', v_sent, 'messages', v_msgs,
                            'queued', (select count(*) from public.owner_alert_queue));
end $function$;

revoke all on function public.owner_alert_flush() from public, anon, authenticated;

-- Announce: the founder hears about a listing the moment it goes live, with the two buttons.
create or replace function public.provider_self_publish_announce(p_provider uuid)
returns bigint
language plpgsql security definer set search_path to '' as $f$
declare v jsonb;
begin
  v := public.provider_self_publish_notice(p_provider);
  if v is null then return null; end if;
  return public.owner_telegram_send_markup(v ->> 'text', v -> 'markup');
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'provider-self-publish-alert', sqlerrm);
  return null;
end $f$;

revoke all on function public.provider_self_publish_announce(uuid) from public, anon, authenticated;

-- The link is the gate: the moment a provider's chat binds, his listing goes up and the founder hears
-- about it. The trigger runs on the binding row, so it fires wherever the binding came from.
create or replace function public.provider_telegram_self_publish()
returns trigger
language plpgsql security definer set search_path to '' as $f$
declare v_id uuid;
begin
  if new.chat_id is null then return new; end if;
  select p.id into v_id from public.providers p where p.user_id = new.user_id;
  if v_id is null then return new; end if;
  if public.provider_self_publish(v_id) then
    perform public.provider_self_publish_announce(v_id);
  end if;
  return new;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'provider-self-publish', sqlerrm);
  return new;
end $f$;

revoke all on function public.provider_telegram_self_publish() from public, anon, authenticated;

drop trigger if exists provider_telegram_self_publish on public.provider_telegram;
create trigger provider_telegram_self_publish
after insert or update of chat_id on public.provider_telegram
for each row execute function public.provider_telegram_self_publish();

-- A provider who was already linked before this existed (or who applies from a phone that is already
-- bound) publishes the moment his application lands, without waiting for a second link.
create or replace function public.provider_self_publish_on_apply()
returns trigger
language plpgsql security definer set search_path to '' as $f$
begin
  if public.provider_self_publish(new.id) then
    perform public.provider_self_publish_announce(new.id);
  end if;
  return new;
end $f$;

revoke all on function public.provider_self_publish_on_apply() from public, anon, authenticated;

drop trigger if exists providers_self_publish_on_apply on public.providers;
create trigger providers_self_publish_on_apply
after insert on public.providers
for each row execute function public.provider_self_publish_on_apply();

-- The founder's two buttons. Only his own chat can decide, and only for a listing that is real.
create or replace function public.owner_provider_decision(
  p_provider uuid,
  p_action text,
  p_chat text,
  p_callback text default null
) returns text
language plpgsql security definer set search_path to '' as $f$
declare
  v_owner text;
  v_action text := lower(pg_catalog.btrim(coalesce(p_action, '')));
  v public.providers%rowtype;
begin
  select decrypted_secret into v_owner from vault.decrypted_secrets where name = 'wasla_telegram_chat_id' limit 1;
  if coalesce(v_owner, '') = '' or pg_catalog.btrim(coalesce(p_chat, '')) <> pg_catalog.btrim(v_owner) then
    return 'ignored';
  end if;

  select * into v from public.providers where id = p_provider;
  if not found then
    perform public.telegram_answer_callback(p_callback, 'الإعلان ده مش موجود');
    return 'missing';
  end if;

  if v_action = 'ok' then
    update public.providers
       set approved = true, active = true, hidden_at = null, hidden_by = null
     where id = v.id;
    perform public.telegram_answer_callback(p_callback, 'تمام، سايبه منشور');
    perform public.telegram_send_to(p_chat, 'سايب إعلان «' || coalesce(v.display_name, '') || '» منشور ✅');
    return 'kept';
  end if;

  if v_action = 'hide' then
    update public.providers
       set approved = false, hidden_at = now(), hidden_by = 'owner_telegram'
     where id = v.id;
    perform public.telegram_answer_callback(p_callback, 'اتشال');
    perform public.telegram_send_to(p_chat, 'إعلان «' || coalesce(v.display_name, '') || '» اتشال من الموقع 🗑');
    return 'hidden';
  end if;

  perform public.telegram_answer_callback(p_callback, 'مش فاهم الطلب');
  return 'ignored';
end $f$;

revoke all on function public.owner_provider_decision(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.owner_provider_decision(uuid, text, text, text) to service_role;

-- The same hide, from the console. Staff only, and it is the same column the button writes, so the two
-- routes cannot disagree about what "hidden" means.
create or replace function public.staff_set_provider_hidden(p_provider uuid, p_hidden boolean)
returns void
language plpgsql security definer set search_path to '' as $f$
declare v public.providers%rowtype;
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  select * into v from public.providers where id = p_provider;
  if not found then raise exception 'مقدم الخدمة مش موجود' using errcode = 'P0002'; end if;
  if p_hidden then
    update public.providers set approved = false, hidden_at = now(), hidden_by = 'admin' where id = v.id;
  else
    update public.providers
       set hidden_at = null, hidden_by = null,
           approved = case when public.provider_self_publish_kind(v.kind) then true else approved end
     where id = v.id;
  end if;
end $f$;

revoke all on function public.staff_set_provider_hidden(uuid, boolean) from public, anon;
grant execute on function public.staff_set_provider_hidden(uuid, boolean) to authenticated;

-- What the section page shows: the tradesmen who put themselves up, newest first, with the badge the
-- section prints for two weeks. Security definer by default, like public_doctors, so the anon browser
-- reads the card and not the provider row.
drop view if exists public.public_provider_cards;
create view public.public_provider_cards as
select p.id,
       p.display_name,
       p.kind,
       p.specialty,
       p.area,
       public.provider_sector_of(p.kind) as sector,
       p.self_published_at,
       (p.self_published_at is not null and p.self_published_at > now() - interval '14 days') as is_new
  from public.providers p
 where p.approved
   and p.active
   and not p.is_test
   and p.kind = 'technician';

grant select on public.public_provider_cards to anon, authenticated;

-- Who signed up and stopped before the link. The 9am review prints this as a plain list: name, section,
-- area, phone. No buttons, because there is nothing to decide until the provider is reachable — the
-- founder reads it and decides whether to call him.
create or replace function public.staff_self_publish_stalled()
returns table(provider_id uuid, display_name text, kind text, sector text, area text, phone text, signed_up_at timestamptz)
language sql stable security definer set search_path to '' as $f$
  select p.id, p.display_name, p.kind, public.provider_sector_of(p.kind), p.area, c.phone, p.created_at
    from public.providers p
    left join public.provider_contacts c on c.provider_id = p.id
   where public.is_staff()
     and public.provider_self_publish_kind(p.kind)
     and not coalesce(p.approved, false)
     and p.hidden_at is null
     and not coalesce(p.is_test, false)
     and not exists (select 1 from public.provider_telegram t
                      where t.user_id = p.user_id and t.chat_id is not null)
   order by p.created_at desc
$f$;

revoke all on function public.staff_self_publish_stalled() from public, anon;
grant execute on function public.staff_self_publish_stalled() to authenticated;
