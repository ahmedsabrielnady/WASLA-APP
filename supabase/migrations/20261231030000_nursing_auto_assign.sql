-- التمريض كان خارج الإسناد التلقائي: الطلب بيقعد من غير مزوّد لحد ما حد من الفريق يسنده بإيده، والمزوّد
-- مش بيتنبه أصلًا. دلوقتي التمريض بيدخل نفس المنطق: أول فني معتمد بيغطي الخدمة، ولو مردّش في ٥ دقايق
-- بيتحوّل لغيره، ولو مفيش حد مؤهل الطلب بيفضل ظاهر في طابور الفريق مع تنبيه لصاحب المنصة — مش بيختفي.

create or replace function public.service_order_pick_provider(p_order uuid, p_exclude uuid[] default '{}'::uuid[])
returns uuid
language plpgsql
security definer
set search_path to ''
as $f$
declare v_item int; v_sector text; v_pid uuid;
begin
  select o.item_id, o.sector into v_item, v_sector from public.orders o where o.id = p_order;
  if v_item is null or v_sector is null or v_sector not in ('maintenance','car','nursing') then return null; end if;
  select p.id into v_pid
  from public.providers p
  join public.provider_service_coverage c
    on c.provider_id = p.id and c.service_item_id = v_item and c.active
  where p.approved and p.active and not p.is_test
    and p.kind in ('technician','merchant')
    -- A home visit means a stranger in the house: nursing goes only to a credential-checked provider.
    and (v_sector <> 'nursing' or p.nursing_credential_verified)
    and not (p.id = any(coalesce(p_exclude, '{}'::uuid[])))
  order by p.last_order_assigned_at nulls first, p.id
  limit 1;
  return v_pid;
end $f$;

create or replace function public.assign_service_order(p_order uuid, p_reason text default 'auto')
returns uuid
language plpgsql
security definer
set search_path to ''
as $f$
declare v_o public.orders%rowtype; v_pid uuid; v_tried uuid[];
begin
  select * into v_o from public.orders where id = p_order for update;
  if not found then return null; end if;
  if v_o.status <> 'new' or v_o.provider_id is not null then return null; end if;
  if v_o.sector not in ('maintenance','car','nursing') or v_o.item_id is null then return null; end if;
  select coalesce(array_agg(a.provider_id), '{}'::uuid[]) into v_tried
  from public.order_assignments a where a.order_id = p_order;
  v_pid := public.service_order_pick_provider(p_order, v_tried);
  if v_pid is null then return null; end if;
  update public.orders set provider_id = v_pid, updated_at = pg_catalog.now() where id = p_order;
  insert into public.order_assignments (order_id, provider_id) values (p_order, v_pid);
  update public.providers set last_order_assigned_at = pg_catalog.now() where id = v_pid;
  return v_pid;
end $f$;

drop trigger if exists orders_auto_assign_service on public.orders;
create trigger orders_auto_assign_service
after insert on public.orders
for each row
when (new.provider_id is null and new.item_id is not null and new.sector in ('maintenance','car','nursing'))
execute function public.orders_auto_assign_service();

create or replace function public.service_order_reassign_tick()
returns int
language plpgsql
security definer
set search_path to ''
as $f$
declare r record; v_next uuid; v_n int := 0;
begin
  for r in
    select a.id as assignment_id, a.provider_id, o.id as order_id, o.ref
    from public.order_assignments a
    join public.orders o on o.id = a.order_id
    where a.closed_at is null
      and o.status = 'new'
      and o.provider_id = a.provider_id
      and o.sector in ('maintenance','car','nursing')
      and a.assigned_at < pg_catalog.now() - interval '5 minutes'
  loop
    update public.order_assignments set closed_at = pg_catalog.now(), outcome = 'timeout' where id = r.assignment_id;
    update public.orders set provider_id = null, updated_at = pg_catalog.now() where id = r.order_id;
    v_next := public.assign_service_order(r.order_id, 'timeout');
    v_n := v_n + 1;
    if v_next is null then
      begin
        perform public.owner_telegram_send(
          'طلب خدمة محتاج إسناد يدوي' || E'\n'
          || 'رقم الطلب: ' || coalesce(r.ref, '')
          || E'\nمحدش قبل الطلب في ٥ دقايق ومفيش فني تاني متاح.'
        );
      exception when others then
        null;
      end;
    end if;
  end loop;
  return v_n;
end $f$;

-- Same closing as the migration that first created them: cron and the insert trigger call these, nobody else.
revoke all on function public.service_order_pick_provider(uuid, uuid[]) from public;
revoke all on function public.assign_service_order(uuid, text) from public;
revoke all on function public.service_order_reassign_tick() from public;
