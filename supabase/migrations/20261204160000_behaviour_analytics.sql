-- Behaviour board: record sector opens, cart adds and orders created, and let an admin read them.
-- "orders" is the per-visit counter (funnel only). "real_orders" counts the orders table, cancelled excluded.

alter table public.view_daily drop constraint if exists view_daily_kind_check;
alter table public.view_daily add constraint view_daily_kind_check
  check (kind = any (array['seller','product','sector','cart','order']));
alter table public.view_session_hits drop constraint if exists view_session_hits_kind_check;
alter table public.view_session_hits add constraint view_session_hits_kind_check
  check (kind = any (array['seller','product','sector','cart','order']));

create or replace function public.record_view(p_kind text, p_target text, p_visitor_key text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_owner uuid; v_day date := (now() at time zone 'Africa/Cairo')::date; v_key text := left(coalesce(p_visitor_key,''),64);
begin
  if p_kind not in ('seller','product','sector','cart','order') or p_target is null or length(v_key) < 8 then return; end if;
  if length(p_target) > 60 then return; end if;
  if p_kind = 'seller' then
    select user_id into v_owner from providers where id::text = p_target;
  elsif p_kind = 'product' then
    select p.user_id into v_owner from products pr join providers p on p.id = pr.merchant_id where pr.id::text = p_target;
  end if;
  if v_owner is not null and v_owner = auth.uid() then return; end if;
  insert into view_session_hits(day, kind, target, visitor_key) values (v_day, p_kind, p_target, v_key) on conflict do nothing;
  if not found then return; end if;
  insert into view_daily(day, kind, target, views) values (v_day, p_kind, p_target, 1)
    on conflict (day, kind, target) do update set views = view_daily.views + 1;
end $function$;

create or replace function public.admin_analytics(p_days integer default 30)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_role text; v_since date := current_date - greatest(1, least(coalesce(p_days,30), 365));
begin
  select role into v_role from profiles where id = auth.uid();
  if v_role is distinct from 'admin' then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'days', p_days,
    'sectors', coalesce((
      select jsonb_agg(jsonb_build_object('code', t.target, 'views', t.views) order by t.views desc)
      from (select target, sum(views)::int as views from view_daily where kind = 'sector' and day >= v_since group by 1 order by 2 desc limit 12) t), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object('name', t.name, 'views', t.views) order by t.views desc)
      from (select coalesce(pr.name, '#' || v.target) as name, sum(v.views)::int as views
            from view_daily v left join products pr on pr.id::text = v.target
            where v.kind = 'product' and v.day >= v_since group by 1 order by 2 desc limit 12) t), '[]'::jsonb),
    'cart_adds', coalesce((select sum(views)::int from view_daily where kind = 'cart' and day >= v_since), 0),
    'orders', coalesce((select sum(views)::int from view_daily where kind = 'order' and day >= v_since), 0),
    'real_orders', coalesce((select count(*)::int from orders where status <> 'cancelled' and created_at >= v_since), 0),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object('q', t.q, 'count', t.n, 'results', t.r) order by t.n desc)
      from (select q, count(*)::int as n, min(results)::int as r from search_queries
            where created_at >= v_since group by 1 order by 2 desc limit 12) t), '[]'::jsonb),
    'zero_results', coalesce((
      select jsonb_agg(jsonb_build_object('q', t.q, 'count', t.n) order by t.n desc)
      from (select q, count(*)::int as n from search_queries
            where results = 0 and created_at >= v_since group by 1 order by 2 desc limit 20) t), '[]'::jsonb)
  );
end $function$;
revoke all on function public.admin_analytics(integer) from public, anon;
grant execute on function public.admin_analytics(integer) to authenticated;

-- Privacy: only an admin reads the raw search terms (admin_analytics is the path), and old rows are removed.
drop policy if exists "staff read searches" on public.search_queries;
create policy "admin read searches" on public.search_queries for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- The two view tables are only ever touched by security definer functions.
alter table public.view_daily enable row level security;
alter table public.view_session_hits enable row level security;
revoke all on public.view_daily, public.view_session_hits from anon, authenticated;

create or replace function public.purge_analytics()
 returns void language sql security definer set search_path to 'public' as $$
  delete from search_queries where created_at < now() - interval '30 days';
  delete from view_session_hits where day < (now() at time zone 'Africa/Cairo')::date - 1;
$$;
revoke all on function public.purge_analytics() from public, anon, authenticated;
-- Needs pg_cron: select cron.schedule('purge-analytics', '15 2 * * *', 'select public.purge_analytics()');
