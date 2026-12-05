-- «اطلب أي حاجة في شبين» by chat: one conversation engine for every messaging channel.
-- Telegram is the first adapter; WhatsApp plugs into the same tables, the same state machine and the
-- same channel_send() later without a rewrite. A chat customer has no website account: the channel
-- and the external user id are the identity, and the phone they type is what the courier calls.

-- A chat customer has no auth.users row, and the flow needs two more states than the website did.
alter table public.custom_requests alter column customer_id drop not null;
alter table public.custom_requests add column if not exists channel text not null default 'web';
alter table public.custom_requests add column if not exists external_user_id text;
alter table public.custom_requests add column if not exists contact_phone text;
alter table public.custom_requests add column if not exists media_note text;

alter table public.custom_requests drop constraint if exists custom_requests_status;
alter table public.custom_requests add constraint custom_requests_status
  check (status in ('new','quoted','accepted','confirmed','cancelled'));

create index if not exists custom_requests_channel_idx
  on public.custom_requests (channel, external_user_id, created_at desc);

-- One open conversation per channel identity. draft carries what the customer already told us, so a
-- half-finished request survives a restart of anything.
create table if not exists public.intake_sessions (
  channel text not null,
  external_id text not null,
  display_name text,
  state text not null default 'idle',
  draft jsonb not null default '{}'::jsonb,
  request_id uuid references public.custom_requests(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (channel, external_id),
  constraint intake_sessions_state check (state in ('idle','area','address','phone','done'))
);
alter table public.intake_sessions enable row level security;
revoke all on public.intake_sessions from anon, authenticated;

-- Every line in and out, in one place, for any channel. This is the record that proves what a
-- customer was actually told, and it is what a WhatsApp adapter will write into unchanged.
create table if not exists public.intake_messages (
  id bigserial primary key,
  channel text not null,
  external_id text not null,
  direction text not null,
  body text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint intake_messages_direction check (direction in ('in','out'))
);
create index if not exists intake_messages_thread_idx
  on public.intake_messages (channel, external_id, created_at desc);
alter table public.intake_messages enable row level security;
revoke all on public.intake_messages from anon, authenticated;


-- Where the media fetcher lives. One row, readable only by the database roles that send.
create table if not exists public.intake_config (
  id int primary key,
  media_url text,
  updated_at timestamptz not null default now(),
  constraint intake_config_single check (id = 1)
);
insert into public.intake_config (id, media_url)
values (1, 'https://yfgvimcqbtthnrbzbhft.supabase.co/functions/v1/channel-intake')
on conflict (id) do update set media_url = excluded.media_url, updated_at = now();
alter table public.intake_config enable row level security;
revoke all on public.intake_config from anon, authenticated;

-- The only place a channel is named when sending. Telegram today; add a WhatsApp branch here when
-- that channel is connected, and nothing above it changes.
create or replace function public.channel_send(p_channel text, p_external text, p_text text)
returns void
language plpgsql security definer set search_path to '' as $function$
begin
  if coalesce(pg_catalog.btrim(p_text), '') = '' then return; end if;
  insert into public.intake_messages (channel, external_id, direction, body)
  values (p_channel, p_external, 'out', p_text);
  if p_channel = 'telegram' then
    perform public.telegram_send_to(p_external, p_text);
  end if;
end $function$;
revoke all on function public.channel_send(text, text, text) from public, anon, authenticated;

-- Egyptian mobile as people actually type it: 01012345678, +201012345678, 00201012345678.
create or replace function public.intake_normalize_phone(p_text text)
returns text
language sql immutable set search_path to '' as $function$
  with d as (
    select regexp_replace(coalesce(p_text, ''), '[^0-9]', '', 'g') as raw
  )
  select case
    when raw ~ '^01[0125][0-9]{8}$' then raw
    when raw ~ '^201[0125][0-9]{8}$' then '0' || substr(raw, 3)
    when raw ~ '^0201[0125][0-9]{8}$' then '0' || substr(raw, 5)
    when raw ~ '^[0-9]{8}$' then '0' || raw
    else null
  end
  from d
$function$;

create or replace function public.intake_status_line(p_request public.custom_requests)
returns text
language plpgsql stable set search_path to '' as $function$
declare v_total text;
begin
  v_total := case when p_request.price_egp is null then ''
    else E'\nالسعر: ' || p_request.price_egp::text || ' ج.م + توصيل ' || coalesce(p_request.delivery_fee_egp, 0)::text || ' ج.م'
  end;
  return 'طلبك ' || p_request.ref || E'\nالحالة: ' || case p_request.status
    when 'new' then 'وصلنا وبنحدد السعر'
    when 'quoted' then 'عرض السعر جاهز'
    when 'accepted' then 'وافقت على العرض وبنأكده'
    when 'confirmed' then 'متأكد وبننفذه'
    when 'cancelled' then 'ملغي'
    else p_request.status end || v_total;
end $function$;

-- One turn of the conversation, for any channel. Returns the reply that was sent.
create or replace function public.intake_turn(
  p_channel text,
  p_external text,
  p_text text default '',
  p_media jsonb default '{}'::jsonb,
  p_display_name text default null
)
returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare
  v_session public.intake_sessions;
  v_text text := pg_catalog.btrim(coalesce(p_text, ''));
  v_photo text[] := '{}';
  v_voice text;
  v_seconds int;
  v_phone text;
  v_body text;
  v_req public.custom_requests;
  v_ref text;
  v_new public.custom_requests;
  v_reply text;
  v_key text := pg_catalog.lower(v_text);
begin
  if coalesce(pg_catalog.btrim(p_channel), '') = '' or coalesce(pg_catalog.btrim(p_external), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'channel and external id are required');
  end if;

  insert into public.intake_sessions (channel, external_id, display_name)
  values (p_channel, p_external, nullif(pg_catalog.btrim(coalesce(p_display_name, '')), ''))
  on conflict (channel, external_id) do update
    set updated_at = pg_catalog.now(),
        display_name = coalesce(public.intake_sessions.display_name, excluded.display_name)
  returning * into v_session;

  if v_text <> '' then
    insert into public.intake_messages (channel, external_id, direction, body)
    values (p_channel, p_external, 'in', v_text);
  elsif p_media <> '{}'::jsonb then
    insert into public.intake_messages (channel, external_id, direction, body, meta)
    values (p_channel, p_external, 'in', '[مرفق]', p_media);
  end if;

  -- Anything the customer sends is judged first: a reference, an answer to an offer, a cancel.
  if v_session.request_id is not null then
    select * into v_req from public.custom_requests where id = v_session.request_id;
  end if;

  if v_text ~* '^[[:space:]]*WQ-[A-Za-z0-9]{4,8}[[:space:]]*$' then
    select * into v_req from public.custom_requests
     where channel = p_channel and external_user_id = p_external
       and ref = pg_catalog.upper(regexp_replace(v_text, '[[:space:]]', '', 'g'))
     order by created_at desc limit 1;
    if v_req.id is null then
      v_reply := 'مفيش طلب بالرقم ده على الشات ده. ابعت رقم الطلب زي ما هو مكتوب، مثال WQ-1234AB.';
    else
      update public.intake_sessions set request_id = v_req.id where channel = p_channel and external_id = p_external;
      v_reply := public.intake_status_line(v_req);
    end if;
    perform public.channel_send(p_channel, p_external, v_reply);
    return jsonb_build_object('ok', true, 'reply', v_reply, 'state', v_session.state);
  end if;

  if v_req.id is not null and v_req.status = 'quoted' and v_key in ('1', 'اوافق', 'أوافق', 'موافق', 'تمام', 'ماشي') then
    update public.custom_requests set status = 'accepted', updated_at = pg_catalog.now()
     where id = v_req.id and status = 'quoted';
    v_reply := 'تمام، وصلتنا موافقتك على عرض ' || v_req.ref || E'.\nهنأكد الطلب ويرجعلك تأكيد نهائي هنا.';
    perform public.channel_send(p_channel, p_external, v_reply);
    return jsonb_build_object('ok', true, 'reply', v_reply, 'state', v_session.state);
  end if;

  if v_req.id is not null and v_req.status in ('new','quoted') and v_key in ('2', 'الغاء', 'إلغاء', 'مش عايز', 'لا') then
    update public.custom_requests set status = 'cancelled', cancelled_at = pg_catalog.now(), updated_at = pg_catalog.now()
     where id = v_req.id;
    v_reply := 'اتلغى طلبك ' || v_req.ref || '. لو احتجت حاجة تانية ابعتلي في أي وقت.';
    perform public.channel_send(p_channel, p_external, v_reply);
    return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'idle');
  end if;

  if p_media ? 'photo_paths' then
    select coalesce(array_agg(value), '{}') into v_photo from jsonb_array_elements_text(p_media->'photo_paths');
  end if;
  v_voice := nullif(p_media->>'voice_path', '');
  v_seconds := nullif(p_media->>'voice_seconds', '')::int;

  -- The order in which a stranger is asked for things. One question per message.
  if v_session.state = 'idle' or v_session.state = 'done' then
    if v_text = '' and v_photo = '{}' and v_voice is null then
      v_reply := 'أهلا بيك في وصلة 👋' || E'\nاكتب اللي محتاجه من أي محل في شبين، أو ابعت صورة أو فويس نوت.';
      perform public.channel_send(p_channel, p_external, v_reply);
      return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'idle');
    end if;
    update public.intake_sessions
       set state = 'area',
           request_id = null,
           draft = jsonb_build_object('body', left(v_text, 800), 'photo_paths', to_jsonb(v_photo),
                                      'voice_path', v_voice, 'voice_seconds', v_seconds),
           updated_at = pg_catalog.now()
     where channel = p_channel and external_id = p_external;
    v_reply := 'تمام، وصلني طلبك ✅' || E'\nالمنطقة اللي نسلم فيها؟ (مثال: شبين القناطر)';
    perform public.channel_send(p_channel, p_external, v_reply);
    return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'area');
  end if;

  if v_session.state = 'area' then
    if pg_catalog.char_length(v_text) < 2 then
      v_reply := 'اكتب اسم المنطقة أو أقرب علامة، مثال: شبين القناطر.';
      perform public.channel_send(p_channel, p_external, v_reply);
      return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'area');
    end if;
    update public.intake_sessions
       set state = 'address', draft = draft || jsonb_build_object('area', left(v_text, 80)), updated_at = pg_catalog.now()
     where channel = p_channel and external_id = p_external;
    v_reply := 'العنوان أو أقرب علامة؟ (الشارع ورقم العمارة أو محل جنبه)';
    perform public.channel_send(p_channel, p_external, v_reply);
    return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'address');
  end if;

  if v_session.state = 'address' then
    if pg_catalog.char_length(v_text) < 4 then
      v_reply := 'اكتب العنوان أوضح شوية عشان نوصل بسهولة.';
      perform public.channel_send(p_channel, p_external, v_reply);
      return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'address');
    end if;
    update public.intake_sessions
       set state = 'phone', draft = draft || jsonb_build_object('address', left(v_text, 200)), updated_at = pg_catalog.now()
     where channel = p_channel and external_id = p_external;
    v_reply := 'رقم موبايلك اللي الكوريير يتصل بيه؟';
    perform public.channel_send(p_channel, p_external, v_reply);
    return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'phone');
  end if;

  if v_session.state = 'phone' then
    v_phone := public.intake_normalize_phone(v_text);
    if v_phone is null then
      v_reply := 'الرقم مش واضح. ابعته بالشكل ده 01012345678.';
      perform public.channel_send(p_channel, p_external, v_reply);
      return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'phone');
    end if;

    v_body := coalesce(nullif(v_session.draft->>'body', ''), '');
    if pg_catalog.char_length(v_body) < 4 then
      v_body := 'طلب من ' || p_channel || ': ' ||
        case when v_voice is not null then 'فويس نوت' when v_photo <> '{}' then 'صورة' else 'طلب' end;
    end if;

    insert into public.custom_requests (customer_id, channel, external_user_id, contact_phone, body,
                                        photo_paths, voice_path, voice_seconds, area, address, media_note)
    values (null, p_channel, p_external, v_phone, left(v_body, 800),
            coalesce(v_photo, '{}'), v_voice, v_seconds,
            nullif(v_session.draft->>'area', ''), nullif(v_session.draft->>'address', ''),
            nullif(v_session.draft->>'media_note', ''))
    returning * into v_new;

    update public.intake_sessions
       set state = 'done', request_id = v_new.id, updated_at = pg_catalog.now()
     where channel = p_channel and external_id = p_external;

    v_reply := 'تم ✅ طلبك رقمه ' || v_new.ref ||
      E'\nهنرجعلك هنا بالسعر ورسوم التوصيل قبل ما ننفذ أي حاجة.' ||
      E'\nتابع طلبك في أي وقت: ابعت رقم الطلب ' || v_new.ref;
    perform public.channel_send(p_channel, p_external, v_reply);
    return jsonb_build_object('ok', true, 'reply', v_reply, 'state', 'done', 'ref', v_new.ref);
  end if;

  v_reply := 'ابعتلي اللي محتاجه وأنا معاك.';
  perform public.channel_send(p_channel, p_external, v_reply);
  return jsonb_build_object('ok', true, 'reply', v_reply, 'state', v_session.state);
end $function$;
revoke all on function public.intake_turn(text, text, text, jsonb, text) from public, anon, authenticated;

-- The operator sets the price in the console; the customer hears it in the same chat and answers there.
-- The operator's confirm is still what makes it a real order.
create or replace function public.notify_custom_request_status()
returns trigger
language plpgsql security definer set search_path to '' as $function$
declare v_text text;
begin
  if coalesce(new.external_user_id, '') = '' or new.channel = 'web' then return new; end if;
  if new.status = 'quoted' and old.status is distinct from 'quoted' then
    v_text := 'عرض السعر لطلبك ' || new.ref || E'\nالسعر: ' || coalesce(new.price_egp, 0)::text ||
      ' ج.م + توصيل ' || coalesce(new.delivery_fee_egp, 0)::text || ' ج.م' ||
      case when coalesce(new.quote_note, '') <> '' then E'\nملاحظة: ' || new.quote_note else '' end ||
      E'\n\nرد بـ 1 لو موافق، أو 2 لو مش عايز.';
    perform public.channel_send(new.channel, new.external_user_id, v_text);
  elsif new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    v_text := 'تم تأكيد طلبك ' || new.ref || ' ✅' ||
      E'\nهنبدأ التنفيذ والتوصيل، وهنكلمك على ' || coalesce(new.contact_phone, 'رقمك') || ' لو احتجنا.';
    perform public.channel_send(new.channel, new.external_user_id, v_text);
  elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    perform public.channel_send(new.channel, new.external_user_id, 'اتلغى طلبك ' || new.ref || '.');
  end if;
  return new;
end $function$;

drop trigger if exists custom_requests_notify_status on public.custom_requests;
create trigger custom_requests_notify_status
  after update of status on public.custom_requests
  for each row execute function public.notify_custom_request_status();

-- Telegram adapter: everything a chat customer sends is a turn. Media is fetched by the
-- channel-intake function (bytes never pass through SQL) and comes back as storage paths.
create or replace function public.intake_telegram_update(p_update jsonb)
returns text
language plpgsql security definer set search_path to '' as $function$
declare
  v_chat text;
  v_text text;
  v_name text;
  v_photo jsonb;
  v_voice jsonb;
  v_secret text;
  v_url text;
begin
  v_chat := coalesce(p_update #>> '{message,chat,id}', '');
  if v_chat = '' then return 'no-chat'; end if;
  v_text := coalesce(p_update #>> '{message,text}', '');
  v_name := coalesce(p_update #>> '{message,from,first_name}', '');

  -- A photo: take the largest size Telegram offers.
  if p_update #> '{message,photo}' is not null then
    select to_jsonb(array[ (elem->>'file_id') ])
      into v_photo
      from jsonb_array_elements(p_update #> '{message,photo}') with ordinality as t(elem, ord)
     order by ord desc limit 1;
  end if;
  if p_update #>> '{message,voice,file_id}' is not null then
    v_voice := jsonb_build_object('file_id', p_update #>> '{message,voice,file_id}',
                                  'seconds', coalesce((p_update #>> '{message,voice,duration}')::int, null));
  end if;

  if v_photo is not null or v_voice is not null then
    select media_url into v_url from public.intake_config where id = 1;
    select public.telegram_hook_secret() into v_secret;
    -- Bytes are fetched by the function; SQL only passes the reference and the identity.
    if coalesce(v_url, '') <> '' then
      perform net.http_post(
        url := v_url,
        body := jsonb_build_object('channel', 'telegram', 'external_id', v_chat, 'display_name', v_name,
                                   'text', v_text, 'photo', v_photo, 'voice', v_voice),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-wasla-hook', coalesce(v_secret, '')),
        timeout_milliseconds := 8000
      );
      return 'media-forwarded';
    end if;
    perform public.channel_send('telegram', v_chat, 'وصلني المرفق بس مش قادر أستلمه دلوقتي. اكتبلي اللي محتاجه في رسالة وأنا معاك.');
    return 'media-unavailable';
  end if;

  perform public.intake_turn('telegram', v_chat, v_text, '{}'::jsonb, v_name);
  return 'turn';
end $function$;
revoke all on function public.intake_telegram_update(jsonb) from public, anon, authenticated;

-- The existing handler keeps merchant linking and hands everything else to the customer flow.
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
  if v_chat is null or (p_update #>> '{message,chat,type}') <> 'private' then return 'ignored'; end if;
  v_text := coalesce(p_update #>> '{message,text}', '');

  if v_text ~* '^/start' then
    v_code := upper(btrim(regexp_replace(v_text, '^/start\s*', '', 'i')));
    if v_code = '' then
      perform public.intake_turn('telegram', v_chat::text, '', '{}'::jsonb, p_update #>> '{message,from,first_name}');
      return 'customer-welcome';
    end if;
    if public.telegram_link_chat(v_code, v_chat) then
      perform public.telegram_send_to(v_chat::text, 'تم ربط الشات بمتجرك على وصلة ✅ هتوصلك هنا تنبيهات الطلبات الجديدة.');
      return 'linked';
    end if;
    return 'invalid-code';
  end if;

  return public.intake_telegram_update(p_update);
end $function$;
revoke all on function public.telegram_handle_update(jsonb) from public, anon, authenticated;

-- A chat customer accepts in the chat; the operator's confirm is still the step that makes it real.
create or replace function public.custom_request_confirm(p_id uuid)
returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare v_row public.custom_requests;
begin
  if not exists (select 1 from public.profiles s where s.id = (select auth.uid()) and s.role in ('admin','staff')) then
    raise exception 'الصفحة دي لفريق التشغيل بس' using errcode = '42501';
  end if;
  update public.custom_requests
     set status = 'confirmed', confirmed_at = now(), updated_at = now()
   where id = p_id and status in ('quoted','accepted') and price_egp is not null
   returning * into v_row;
  if not found then raise exception 'لازم تسعر الطلب الأول قبل التأكيد' using errcode = '22023'; end if;
  return jsonb_build_object('id', v_row.id, 'ref', v_row.ref, 'status', v_row.status);
end $function$;
grant execute on function public.custom_request_confirm(uuid) to authenticated;

-- The bot token stays server-side: only the service role (which already has full database access)
-- can read it, and it is used for getFile and the download inside the channel-intake function.
create or replace function public.intake_bot_token()
returns text
language sql security definer set search_path to '' as $function$
  select decrypted_secret from vault.decrypted_secrets where name = 'wasla_telegram_bot_token' limit 1
$function$;
revoke all on function public.intake_bot_token() from public, anon, authenticated;
grant execute on function public.intake_bot_token() to service_role;
