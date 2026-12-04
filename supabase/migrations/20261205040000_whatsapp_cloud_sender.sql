-- WhatsApp Cloud API sender for customer order updates, behind a switch.
-- Nothing sends until public.whatsapp_config.enabled is true and the token exists in the vault, so the
-- day the business account is approved this is a two-value flip. Every attempt and every outcome is
-- logged in public.whatsapp_messages, and no failure can ever block an order.

create table if not exists public.whatsapp_config (
  id int primary key,
  enabled boolean not null default false,
  phone_number_id text,
  api_version text not null default 'v23.0',
  lang text not null default 'ar',
  tpl_order_confirmed text not null default 'wasla_order_confirmed',
  tpl_order_on_the_way text not null default 'wasla_order_on_the_way',
  updated_at timestamptz not null default now(),
  constraint whatsapp_config_single check (id = 1)
);
insert into public.whatsapp_config (id) values (1) on conflict (id) do nothing;
alter table public.whatsapp_config enable row level security;
revoke all on public.whatsapp_config from anon, authenticated;

create table if not exists public.whatsapp_messages (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_id uuid,
  to_phone text,
  template text,
  params jsonb,
  status text not null default 'queued',
  request_id bigint,
  http_status int,
  error text,
  response jsonb,
  constraint whatsapp_messages_status check (status in ('queued','sent','failed','skipped'))
);
create index if not exists whatsapp_messages_created_idx on public.whatsapp_messages (created_at desc);
create index if not exists whatsapp_messages_request_idx on public.whatsapp_messages (request_id);
alter table public.whatsapp_messages enable row level security;
revoke all on public.whatsapp_messages from anon, authenticated;

-- 01xxxxxxxxx -> +201xxxxxxxxx, and anything already international is kept.
create or replace function public.whatsapp_phone(p text)
returns text language sql immutable set search_path to '' as $function$
  select case
    when regexp_replace(coalesce(p,''), '\D', '', 'g') ~ '^01[0-25][0-9]{8}$'
      then '+20' || substr(regexp_replace(p, '\D', '', 'g'), 2)
    when regexp_replace(coalesce(p,''), '\D', '', 'g') ~ '^201[0-25][0-9]{8}$'
      then '+' || regexp_replace(p, '\D', '', 'g')
    when coalesce(p,'') ~ '^\+[1-9][0-9]{7,14}$' then p
    else null
  end
$function$;

create or replace function public.whatsapp_send_template(
  p_to text,
  p_template text,
  p_params jsonb default '[]'::jsonb,
  p_order uuid default null,
  p_lang text default null
) returns bigint
language plpgsql security definer set search_path to '' as $function$
declare
  v_cfg public.whatsapp_config;
  v_token text;
  v_phone_id text;
  v_to text;
  v_body jsonb;
  v_params jsonb;
  v_req bigint;
  v_id bigint;
  v_lang text;
begin
  select * into v_cfg from public.whatsapp_config where id = 1;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'wasla_whatsapp_token' limit 1;
  v_phone_id := coalesce(nullif(btrim(v_cfg.phone_number_id), ''),
                         (select decrypted_secret from vault.decrypted_secrets where name = 'wasla_whatsapp_phone_id' limit 1));
  v_to := public.whatsapp_phone(p_to);
  v_lang := coalesce(nullif(btrim(p_lang), ''), v_cfg.lang, 'ar');

  if not coalesce(v_cfg.enabled, false) then
    insert into public.whatsapp_messages (order_id, to_phone, template, params, status, error)
    values (p_order, v_to, p_template, p_params, 'skipped', 'whatsapp is off')
    returning id into v_id;
    return v_id;
  end if;

  if coalesce(v_token, '') = '' or coalesce(v_phone_id, '') = '' then
    insert into public.whatsapp_messages (order_id, to_phone, template, params, status, error)
    values (p_order, v_to, p_template, p_params, 'failed', 'missing token or phone number id')
    returning id into v_id;
    return v_id;
  end if;

  if v_to is null then
    insert into public.whatsapp_messages (order_id, to_phone, template, params, status, error)
    values (p_order, p_to, p_template, p_params, 'failed', 'bad phone number')
    returning id into v_id;
    return v_id;
  end if;

  select jsonb_agg(jsonb_build_object('type', 'text', 'text', coalesce(p_params->>(i - 1), '')) order by i)
    into v_params
    from generate_series(1, coalesce(jsonb_array_length(coalesce(p_params, '[]'::jsonb)), 0)) i;

  v_body := jsonb_build_object(
    'messaging_product', 'whatsapp',
    'to', v_to,
    'type', 'template',
    'template', jsonb_build_object(
      'name', p_template,
      'language', jsonb_build_object('code', v_lang),
      'components', case
        when v_params is null then '[]'::jsonb
        else jsonb_build_array(jsonb_build_object('type', 'body', 'parameters', v_params))
      end
    )
  );

  insert into public.whatsapp_messages (order_id, to_phone, template, params, status)
  values (p_order, v_to, p_template, p_params, 'queued')
  returning id into v_id;

  select net.http_post(
    url := 'https://graph.facebook.com/' || v_cfg.api_version || '/' || v_phone_id || '/messages',
    body := v_body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
    timeout_milliseconds := 8000
  ) into v_req;

  update public.whatsapp_messages set request_id = v_req, updated_at = now() where id = v_id;
  return v_id;
exception when others then
  insert into public.whatsapp_messages (order_id, to_phone, template, params, status, error)
  values (p_order, p_to, p_template, p_params, 'failed', left(sqlerrm, 500))
  returning id into v_id;
  return v_id; -- a notification must never break the order
end $function$;

-- Fills in the outcome of every attempt that has an answer waiting in pg_net.
create or replace function public.whatsapp_collect_responses()
returns int
language plpgsql security definer set search_path to '' as $function$
declare v_row record; v_n int := 0; v_content jsonb;
begin
  for v_row in
    select m.id, m.request_id, r.status_code, r.content, coalesce(r.error_msg, '') as err
      from public.whatsapp_messages m
      join net._http_response r on r.id = m.request_id
     where m.status = 'queued'
     order by m.id
     limit 200
  loop
    v_content := nullif(v_row.content, '')::jsonb;
    if v_row.status_code between 200 and 299 and coalesce(v_content->>'error', '') = '' then
      update public.whatsapp_messages
         set status = 'sent', http_status = v_row.status_code, response = v_content, updated_at = now()
       where id = v_row.id;
    else
      update public.whatsapp_messages
         set status = 'failed', http_status = v_row.status_code, response = v_content,
             error = coalesce(nullif(v_content #>> '{error,message}', ''), nullif(v_row.err, ''), 'http ' || coalesce(v_row.status_code::text, '?')),
             updated_at = now()
       where id = v_row.id;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;

-- The two customer moments. Nothing else, and never a marketing message.
create or replace function public.whatsapp_order_notify()
returns trigger
language plpgsql security definer set search_path to '' as $function$
declare
  v_cfg public.whatsapp_config;
  v_phone text;
  v_store text;
  v_courier text;
  v_total int;
begin
  select * into v_cfg from public.whatsapp_config where id = 1;
  if not coalesce(v_cfg.enabled, false) then return new; end if;
  if new.customer_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;

  select p.phone into v_phone from public.profiles p where p.id = new.customer_id;
  select p.display_name into v_store from public.providers p where p.id = new.provider_id;
  v_total := coalesce(nullif(new.payment_due_egp, 0),
                      coalesce(new.price_egp, 0) + coalesce(new.delivery_fee_egp, 0));

  if new.status = 'confirmed' then
    perform public.whatsapp_send_template(
      v_phone,
      v_cfg.tpl_order_confirmed,
      jsonb_build_array(coalesce(v_store, 'متجرك'), coalesce(new.ref, left(new.id::text, 8)), v_total::text),
      new.id);
  elsif new.status = 'out_for_delivery' then
    select p.display_name into v_courier from public.providers p where p.id = new.provider_id and p.kind = 'courier';
    perform public.whatsapp_send_template(
      v_phone,
      v_cfg.tpl_order_on_the_way,
      jsonb_build_array(coalesce(new.ref, left(new.id::text, 8)), coalesce(v_courier, 'مندوب وصلة')),
      new.id);
  end if;
  return new;
exception when others then
  return new;
end $function$;

drop trigger if exists orders_whatsapp_notify on public.orders;
create trigger orders_whatsapp_notify
  after insert or update of status on public.orders
  for each row execute function public.whatsapp_order_notify();

-- What the console shows and what the console can test.
create or replace function public.whatsapp_status()
returns jsonb
language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'enabled', coalesce(c.enabled, false),
    'has_token', exists (select 1 from vault.decrypted_secrets where name = 'wasla_whatsapp_token'),
    'phone_number_id_set', coalesce(nullif(btrim(c.phone_number_id), ''), '') <> ''
      or exists (select 1 from vault.decrypted_secrets where name = 'wasla_whatsapp_phone_id'),
    'api_version', c.api_version,
    'lang', c.lang,
    'templates', jsonb_build_object('confirmed', c.tpl_order_confirmed, 'on_the_way', c.tpl_order_on_the_way),
    'sent', (select count(*) from public.whatsapp_messages where status = 'sent'),
    'failed', (select count(*) from public.whatsapp_messages where status = 'failed')
  )
  from public.whatsapp_config c where c.id = 1
$function$;

create or replace function public.whatsapp_recent(p_limit int default 20)
returns table (id bigint, created_at timestamptz, to_phone text, template text, status text, http_status int, error text)
language sql stable security definer set search_path to '' as $function$
  select m.id, m.created_at, m.to_phone, m.template, m.status, m.http_status, m.error
    from public.whatsapp_messages m
   where exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff'))
   order by m.id desc
   limit greatest(1, least(coalesce(p_limit, 20), 100))
$function$;

create or replace function public.whatsapp_test_send(p_to text, p_template text default 'confirmed')
returns bigint
language plpgsql security definer set search_path to '' as $function$
declare v_cfg public.whatsapp_config; v_tpl text;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','staff')) then
    raise exception 'الصفحة دي لفريق التشغيل بس' using errcode = '42501';
  end if;
  select * into v_cfg from public.whatsapp_config where id = 1;
  v_tpl := case when p_template = 'on_the_way' then v_cfg.tpl_order_on_the_way else v_cfg.tpl_order_confirmed end;
  if p_template = 'on_the_way' then
    return public.whatsapp_send_template(p_to, v_tpl, jsonb_build_array('TEST-' || to_char(now(), 'HH24MISS'), 'مندوب وصلة'));
  end if;
  return public.whatsapp_send_template(p_to, v_tpl, jsonb_build_array('متجر وصلة', 'TEST-' || to_char(now(), 'HH24MISS'), '100'));
end $function$;

grant execute on function public.whatsapp_status() to authenticated;
grant execute on function public.whatsapp_recent(int) to authenticated;
grant execute on function public.whatsapp_test_send(text, text) to authenticated;
revoke all on function public.whatsapp_send_template(text, text, jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.whatsapp_collect_responses() from public, anon, authenticated;
revoke all on function public.whatsapp_order_notify() from public, anon, authenticated;

do $$ begin perform cron.unschedule('whatsapp-collect'); exception when others then null; end $$;
select cron.schedule('whatsapp-collect', '* * * * *', $cron$select public.whatsapp_collect_responses()$cron$);
