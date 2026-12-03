-- Web Push for order alerts.
-- Device subscriptions (public.push_subscriptions) and the two device RPCs already exist.
-- This adds the server half: one trigger on notifications (the same row the in-app alert reads),
-- one read function for the sender, and the service-role plumbing for the Edge Function.
--
-- Secrets are provisioned where the function is deployed, never in this file:
--   vault 'wasla_push_hook'      shared header between the database and the function (generated in SQL)
--   vault 'wasla_push_fn_url'    the deployed function URL (no URL = no call)
--   vault 'wasla_vapid_private'  VAPID private key (base64url, 32 bytes)
--   vault 'wasla_vapid_public'   VAPID public key (base64url, uncompressed point, 87 chars)
--   vault 'wasla_vapid_subject'  contact for the push service (a URL or mailto:)

-- Shared secret between the database and the Edge Function. Generated here, never printed or typed by a person.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'wasla_push_hook') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'wasla_push_hook', 'Web Push hook secret');
  end if;
end $$;

create or replace function public.push_hook_secret() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'wasla_push_hook' limit 1
$$;
revoke all on function public.push_hook_secret() from public, anon, authenticated;
grant execute on function public.push_hook_secret() to service_role;

-- The VAPID key pair and contact, read by the sender only.
create or replace function public.push_vapid() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'private', (select decrypted_secret from vault.decrypted_secrets where name = 'wasla_vapid_private' limit 1),
    'public',  (select decrypted_secret from vault.decrypted_secrets where name = 'wasla_vapid_public' limit 1),
    'subject', (select decrypted_secret from vault.decrypted_secrets where name = 'wasla_vapid_subject' limit 1)
  )
$$;
revoke all on function public.push_vapid() from public, anon, authenticated;
grant execute on function public.push_vapid() to service_role;

-- A device that answers 404/410 is gone; drop it so the next alert skips it.
create or replace function public.push_drop_endpoint(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint
$$;
revoke all on function public.push_drop_endpoint(text) from public, anon, authenticated;
grant execute on function public.push_drop_endpoint(text) to service_role;

-- What the sender needs for one alert: the same line the in-app alert shows, and the user's devices.
-- The body is built from notifications.info, which is what the in-app list renders, so the two cannot drift.
create or replace function public.push_alert_for(p_notification uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_row record; v_body text; v_targets jsonb;
begin
  select id, user_id, kind, ref_id, info into v_row from public.notifications where id = p_notification;
  if v_row.id is null then return null; end if;
  v_body := case v_row.kind
    when 'provider_new_order' then nullif(pg_catalog.btrim(pg_catalog.concat_ws(' ', 'طلب جديد:', v_row.info)), '')
    else null
  end;
  if v_body is null then return null; end if;
  select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)) into v_targets
    from public.push_subscriptions s where s.user_id = v_row.user_id;
  if v_targets is null then return null; end if;
  return jsonb_build_object(
    'title', 'وصلة',
    'body', v_body,
    'url', '/?view=provider',
    'tag', 'wasla-order-' || coalesce(v_row.ref_id::text, v_row.id::text),
    'targets', v_targets
  );
end $$;
revoke all on function public.push_alert_for(uuid) from public, anon, authenticated;
grant execute on function public.push_alert_for(uuid) to service_role;

-- Fires the sender after a provider_new_order notification row exists and that user has a device.
-- The function URL lives in vault; no URL means no call, so the trigger is inert until a sender is deployed.
create or replace function public.notify_push_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  if new.kind <> 'provider_new_order' then return null; end if;
  if not exists (select 1 from public.push_subscriptions where user_id = new.user_id) then return null; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'wasla_push_fn_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'wasla_push_hook' limit 1;
  if v_url is null or v_secret is null then return null; end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('notification_id', new.id),
    headers := jsonb_build_object('content-type', 'application/json', 'x-wasla-hook', v_secret)
  );
  return null;
exception when others then
  return null; -- an alert failure must never block the order
end $$;
revoke all on function public.notify_push_alert() from public, anon, authenticated;

drop trigger if exists notifications_push_alert on public.notifications;
create trigger notifications_push_alert
  after insert on public.notifications
  for each row execute function public.notify_push_alert();
