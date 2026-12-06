-- A delivered Telegram message sat in public.channel_sends with ok = null (row 17, 2026-12-06 20:20:57 UTC,
-- net._http_response 544 = HTTP 200, message_id 42). The only reconcile step lived inside
-- channel_health_check(), which cron runs once a day at 05:10, and pg_net keeps its stored responses for
-- only a few hours — so most sends were never matched to their response and the log showed neither
-- «sent» nor «failed». The reconcile now runs on its own every minute.

create or replace function public.channel_sends_reconcile()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_n integer;
begin
  with done as (
    update public.channel_sends s
       set ok = (r.status_code = 200 and coalesce(r.content, '') not like '%"ok":false%'),
           status_code = r.status_code,
           error = nullif(r.content, ''),
           resolved_at = now()
      from net._http_response r
     where r.id = s.request_id
       and s.resolved_at is null
       and s.created_at > now() - interval '3 days'
    returning 1
  )
  select count(*) into v_n from done;
  return coalesce(v_n, 0);
end $function$;

revoke all on function public.channel_sends_reconcile() from public;

-- Idempotent: drop a previous job of the same name before scheduling.
select cron.unschedule('channel-sends-reconcile')
 where exists (select 1 from cron.job where jobname = 'channel-sends-reconcile');
select cron.schedule('channel-sends-reconcile', '* * * * *', $cron$select public.channel_sends_reconcile()$cron$);
