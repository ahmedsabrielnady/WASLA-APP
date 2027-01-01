-- Two things this fixes.
--
-- 1. products had no is_test column at all, so a seeded test product was
--    indistinguishable from a real one on the product level. Every report that
--    counted products had to guess, and one did guess wrong.
-- 2. "متجر اختباري — لا تحذف" carried is_test = false: a store whose own name
--    says it is a test store was passing every is_test filter as real traffic.
--
-- The dashboard health card also read raw counters while the health line read
-- test-excluded ones, so it showed «تليجرام رفض = 2» next to «القناة سليمة».

alter table public.products add column if not exists is_test boolean not null default false;

update public.providers p set is_test = true
 where p.display_name = 'متجر اختباري — لا تحذف' and p.is_test is not true;

update public.products pr set is_test = true
 where pr.is_test is not true
   and pr.merchant_id in (select id from public.providers where is_test);

-- The counters now count what the health line counts: same is_test_channel_target
-- predicate, so the card can never contradict the chip next to it. The excluded
-- volume comes back separately so the number is not hidden, just labelled.
create or replace function public.staff_channel_health()
returns jsonb language plpgsql security definer set search_path to ''
as $f$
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
    'unassigned_new', (select count(*) from public.orders where provider_id is null and status = 'new'),
    'purge_last_at', (select ran_at from public.location_purge_runs order by ran_at desc limit 1),
    'purge_last_deleted', (select deleted_total from public.location_purge_runs order by ran_at desc limit 1),
    'purge_runs_7d', (select count(*) from public.location_purge_runs where ran_at > now() - interval '7 days'),
    'owner_alert', jsonb_build_object(
      'ready', (select count(*) from vault.decrypted_secrets where name in ('wasla_telegram_bot_token','wasla_telegram_chat_id')) = 2,
      'last_failure_reason', (select reason from public.channel_send_failures where target = 'owner' order by created_at desc limit 1),
      'last_success_at', (select created_at from public.channel_sends where target = 'owner' and ok is not false order by created_at desc limit 1)
    )
  ) into v;
  return v;
end $f$;

revoke all on function public.staff_channel_health() from public, anon;
grant execute on function public.staff_channel_health() to authenticated;
