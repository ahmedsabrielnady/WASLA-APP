-- The location purge is privacy work: if it stops, nothing else notices. Every run now leaves one small
-- row saying when it ran and how many rows it deleted, and the alerts-health card shows the last run so a
-- silent stop is visible on the console instead of only in a log nobody opens.

create table if not exists public.location_purge_runs (
  id bigserial primary key,
  ran_at timestamptz not null default now(),
  deleted_total integer not null default 0,
  deleted_order_locations integer not null default 0,
  deleted_delivery_locations integer not null default 0,
  deleted_delivery_contacts integer not null default 0
);

alter table public.location_purge_runs enable row level security;
revoke all on public.location_purge_runs from anon, authenticated;

create or replace function public.purge_expired_locations()
returns integer
language plpgsql
security definer
set search_path to ''
as $f$
declare n integer := 0; m integer; a integer := 0; b integer := 0; c integer := 0;
begin
  delete from public.order_locations l using public.orders o where o.id = l.order_id and o.status in ('done','cancelled') and o.updated_at < now() - interval '30 days';
  get diagnostics m = row_count; a := m; n := n + m;
  delete from public.delivery_request_locations l using public.delivery_requests d where d.id = l.request_id and d.status in ('delivered','cancelled') and d.updated_at < now() - interval '30 days';
  get diagnostics m = row_count; b := m; n := n + m;
  delete from public.delivery_request_contacts k using public.delivery_requests d where d.id = k.request_id and d.status in ('delivered','cancelled') and d.updated_at < now() - interval '30 days';
  get diagnostics m = row_count; c := m; n := n + m;
  insert into public.location_purge_runs (deleted_total, deleted_order_locations, deleted_delivery_locations, deleted_delivery_contacts)
  values (n, a, b, c);
  return n;
end $f$;

create or replace function public.staff_channel_health()
returns jsonb language plpgsql security definer set search_path to ''
as $f$
declare v jsonb;
begin
  if not public.is_staff() then raise exception 'مسموح للسكرتارية بس' using errcode = '42501'; end if;
  select jsonb_build_object(
    'last_check_at', (select ran_at from public.platform_health_checks order by ran_at desc limit 1),
    'ok', (select ok from public.platform_health_checks order by ran_at desc limit 1),
    'detail', (select detail from public.platform_health_checks order by ran_at desc limit 1),
    'failures_24h', (select count(*) from public.channel_send_failures where created_at > now() - interval '24 hours'),
    'last_failure_at', (select created_at from public.channel_send_failures order by created_at desc limit 1),
    'last_failure_reason', (select reason from public.channel_send_failures order by created_at desc limit 1),
    'sends_24h', (select count(*) from public.channel_sends where created_at > now() - interval '24 hours'),
    'refused_24h', (select count(*) from public.channel_sends where ok is false and created_at > now() - interval '24 hours'),
    'unassigned_new', (select count(*) from public.orders where provider_id is null and status = 'new'),
    'purge_last_at', (select ran_at from public.location_purge_runs order by ran_at desc limit 1),
    'purge_last_deleted', (select deleted_total from public.location_purge_runs order by ran_at desc limit 1),
    'purge_runs_7d', (select count(*) from public.location_purge_runs where ran_at > now() - interval '7 days')
  ) into v;
  return v;
end $f$;
