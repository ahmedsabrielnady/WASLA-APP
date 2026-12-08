-- One definition of "the merchant can be reached", used by both the owner fallback and the health push.
--
-- channel_health_push_allowed() counted a phone number in provider_contacts as reachability, but a
-- phone is contact information: no path sends an order alert to it. So a stuck order behind a
-- phone-only merchant was not counted as costing anything, and the owner was not pushed. It now uses
-- public.merchant_has_channel(), the same test merchant_unreachable_owner_alert() uses.

create or replace function public.channel_health_push_allowed()
returns boolean language plpgsql stable security definer set search_path = '' as $function$
declare
  v_now boolean; v_prev boolean; v_stuck int;
begin
  -- The verdict this push belongs to, and the one before it: a flip is news.
  select ok into v_now from public.platform_health_checks order by ran_at desc limit 1;
  select ok into v_prev from public.platform_health_checks order by ran_at desc offset 1 limit 1;
  -- A real order waiting on a merchant nobody can reach is the gap costing money right now.
  select count(*) into v_stuck
    from public.orders o
    join public.providers p on p.id = o.provider_id
   where o.status in ('new', 'confirmed', 'in_progress')
     and not coalesce(o.is_test, false)
     and not public.merchant_has_channel(p.user_id);
  return v_prev is distinct from v_now or v_stuck > 0;
end $function$;

revoke all on function public.channel_health_push_allowed() from public, anon, authenticated;
grant execute on function public.channel_health_push_allowed() to service_role;
