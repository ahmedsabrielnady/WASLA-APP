-- wasla-test ONLY. Draft. Founder-only read/write of loyalty settings. Settings only, no payouts.
create or replace function public.admin_get_loyalty_config() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c public.loyalty_config%rowtype;
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid and role = 'admin') then
    raise exception 'هذه العملية مخصصة للمؤسس فقط' using errcode = '42501'; end if;
  select * into c from public.loyalty_config where id = 1;
  return jsonb_build_object('points_per_100egp', c.points_per_100egp, 'cashback_bp', c.cashback_bp, 'silver_points', c.silver_points, 'gold_points', c.gold_points);
end $$;
revoke all on function public.admin_get_loyalty_config() from public, anon;
grant execute on function public.admin_get_loyalty_config() to authenticated;

create or replace function public.admin_set_loyalty_config(p_points_per_100egp int, p_cashback_bp int, p_silver int, p_gold int) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid and role = 'admin') then
    raise exception 'هذه العملية مخصصة للمؤسس فقط' using errcode = '42501'; end if;
  if p_points_per_100egp is null or p_points_per_100egp not between 0 and 100 then raise exception 'النقاط لكل 100 جنيه من 0 إلى 100' using errcode = 'P0001'; end if;
  if p_cashback_bp is null or p_cashback_bp not between 0 and 1000 then raise exception 'الكاش باك من 0 إلى 10%%' using errcode = 'P0001'; end if;
  if p_silver is null or p_gold is null or p_silver < 1 or p_gold <= p_silver then raise exception 'حد الذهبي لازم يكون أكبر من الفضي' using errcode = 'P0001'; end if;
  update public.loyalty_config set points_per_100egp = p_points_per_100egp, cashback_bp = p_cashback_bp, silver_points = p_silver, gold_points = p_gold, updated_at = now() where id = 1;
end $$;
revoke all on function public.admin_set_loyalty_config(int,int,int,int) from public, anon;
grant execute on function public.admin_set_loyalty_config(int,int,int,int) to authenticated;
