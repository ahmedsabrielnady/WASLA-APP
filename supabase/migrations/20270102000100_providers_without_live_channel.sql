-- The operations console needs one number above all others: how many approved providers nobody can
-- reach. A live channel is a linked Telegram or a push subscription. A phone number is not one: it
-- means a human opens WhatsApp by hand, which is exactly what the owner alert asks him to do.
create or replace function public.staff_channel_health()
returns jsonb
language plpgsql
security definer set search_path to '' as $function$
declare v jsonb;
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  select jsonb_build_object(
    'last_check_at', (select ran_at from public.platform_health_checks order by ran_at desc limit 1),
    'ok', (select ok from public.platform_health_checks order by ran_at desc limit 1),
    'level', (select level from public.platform_health_checks order by ran_at desc limit 1),
    'detail', (select detail from public.platform_health_checks order by ran_at desc limit 1),
    'failures_24h', (select count(*) from public.channel_send_failures where created_at > now() - interval '24 hours' and not public.is_test_channel_target(target)),
    'last_failure_at', (select created_at from public.channel_send_failures where created_at > now() - interval '24 hours' and not public.is_test_channel_target(target) order by created_at desc limit 1),
    'last_failure_reason', (select reason from public.channel_send_failures where created_at > now() - interval '24 hours' and not public.is_test_channel_target(target) order by created_at desc limit 1),
    'sends_24h', (select count(*) from public.channel_sends where created_at > now() - interval '24 hours' and not public.is_test_channel_target(target)),
    'refused_24h', (select count(*) from public.channel_sends where ok is false and created_at > now() - interval '24 hours' and not public.is_test_channel_target(target)),
    'test_excluded_24h', (select count(*) from public.channel_sends where created_at > now() - interval '24 hours' and public.is_test_channel_target(target)),
    'reminders_sent_24h', (select count(*) from public.clinic_reminders where sent_at > now() - interval '24 hours'),
    'reminders_skipped_24h', (select count(*) from public.clinic_reminders where skipped_at > now() - interval '24 hours'),
    'unassigned_new', (select count(*) from public.orders where provider_id is null and status = 'new'),
    'purge_last_at', (select ran_at from public.location_purge_runs order by ran_at desc limit 1),
    'purge_last_deleted', (select deleted_total from public.location_purge_runs order by ran_at desc limit 1),
    'purge_runs_7d', (select count(*) from public.location_purge_runs where ran_at > now() - interval '7 days'),
    'providers_no_live_channel', (
      select count(*) from public.providers p
      where p.approved
        and not coalesce(p.is_test, false)
        and not exists (select 1 from public.provider_telegram t where t.user_id = p.user_id and t.chat_id is not null)
        and not exists (select 1 from public.push_subscriptions s where s.user_id = p.user_id)
    ),
    'owner_alert', jsonb_build_object(
      'ready', (select count(*) from vault.decrypted_secrets where name in ('wasla_telegram_bot_token','wasla_telegram_chat_id')) = 2,
      'last_failure_reason', (select reason from public.channel_send_failures where target = 'owner' order by created_at desc limit 1),
      'last_success_at', (select created_at from public.channel_sends where target = 'owner' and ok is not false order by created_at desc limit 1)
    )
  ) into v;
  return v;
end $function$;
