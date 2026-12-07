-- Round-robin assignment for home-service orders (maintenance, car).
-- A service order lands with no provider. It goes to the approved technician who covers that item and
-- has waited longest, gets the bell line and the Telegram alert, and if he has not accepted after five
-- minutes the order moves to the next technician. When nobody is left the order stays unassigned and the
-- owner hears about it, so an order is never dropped silently.

alter table public.providers add column if not exists last_order_assigned_at timestamptz;

create table if not exists public.order_assignments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  provider_id uuid not null references public.providers(id) on delete cascade,
  assigned_at timestamptz not null default pg_catalog.now(),
  closed_at timestamptz,
  outcome text
);
create index if not exists order_assignments_open_idx on public.order_assignments (order_id) where closed_at is null;
alter table public.order_assignments enable row level security;
revoke all on public.order_assignments from anon, authenticated;
grant select on public.order_assignments to authenticated;
drop policy if exists order_assignments_staff_read on public.order_assignments;
create policy order_assignments_staff_read on public.order_assignments for select to authenticated using (public.is_staff());

-- The next technician for an order: approved, active, not a test row, covering the exact service item,
-- and never-assigned or longest-idle first. Providers already tried on this order are skipped.
create or replace function public.service_order_pick_provider(p_order uuid, p_exclude uuid[] default '{}'::uuid[])
returns uuid
language plpgsql
security definer
set search_path to ''
as $f$
declare v_item int; v_sector text; v_pid uuid;
begin
  select o.item_id, o.sector into v_item, v_sector from public.orders o where o.id = p_order;
  if v_item is null or v_sector is null or v_sector not in ('maintenance','car') then return null; end if;
  select p.id into v_pid
  from public.providers p
  join public.provider_service_coverage c
    on c.provider_id = p.id and c.service_item_id = v_item and c.active
  where p.approved and p.active and not p.is_test
    and p.kind in ('technician','merchant')
    and not (p.id = any(coalesce(p_exclude, '{}'::uuid[])))
  order by p.last_order_assigned_at nulls first, p.id
  limit 1;
  return v_pid;
end $f$;

-- Assigns the order to the next technician. Returns the provider id, or null when nobody is left.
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
  if v_o.sector not in ('maintenance','car') or v_o.item_id is null then return null; end if;
  select coalesce(array_agg(a.provider_id), '{}'::uuid[]) into v_tried
  from public.order_assignments a where a.order_id = p_order;
  v_pid := public.service_order_pick_provider(p_order, v_tried);
  if v_pid is null then return null; end if;
  update public.orders set provider_id = v_pid, updated_at = pg_catalog.now() where id = p_order;
  insert into public.order_assignments (order_id, provider_id) values (p_order, v_pid);
  update public.providers set last_order_assigned_at = pg_catalog.now() where id = v_pid;
  return v_pid;
end $f$;

-- A service order arriving with no provider is assigned at insert time. An assignment problem must never
-- block the customer's order, so the trigger swallows its own errors.
create or replace function public.orders_auto_assign_service()
returns trigger
language plpgsql
security definer
set search_path to ''
as $f$
begin
  perform public.assign_service_order(new.id, 'auto');
  return new;
exception when others then
  return new;
end $f$;

drop trigger if exists orders_auto_assign_service on public.orders;
create trigger orders_auto_assign_service
after insert on public.orders
for each row
when (new.provider_id is null and new.item_id is not null and new.sector in ('maintenance','car'))
execute function public.orders_auto_assign_service();

-- Five minutes without an answer and the order moves on. The last technician to say no sends the order
-- back to the owner instead of letting it sit with nobody.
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
      and o.sector in ('maintenance','car')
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

revoke all on function public.service_order_pick_provider(uuid, uuid[]) from public;
revoke all on function public.assign_service_order(uuid, text) from public;
revoke all on function public.service_order_reassign_tick() from public;

-- The technician answers from his own page. Accepting confirms the order; apologising sends it straight
-- to the next technician without waiting for the five-minute timer.
create or replace function public.provider_accept_service_order(p_order uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $f$
declare v_uid uuid := (select auth.uid()); v_pid uuid; v_o public.orders%rowtype;
begin
  if v_uid is null then raise exception 'سجل الدخول الأول' using errcode = '28000'; end if;
  select id into v_pid from public.providers
  where user_id = v_uid and approved and active and not is_test;
  if v_pid is null then raise exception 'حسابك غير معتمد أو غير نشط' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'الطلب غير موجود' using errcode = 'P0002'; end if;
  if v_o.provider_id is distinct from v_pid then raise exception 'الطلب مش مسند إليك' using errcode = '42501'; end if;
  if v_o.status <> 'new' then raise exception 'الطلب مش في انتظار ردك' using errcode = '42501'; end if;
  update public.orders set status = 'confirmed', updated_at = pg_catalog.now() where id = p_order;
  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (p_order, v_uid, 'new', 'confirmed', 'الفني قبل الطلب');
  update public.order_assignments set closed_at = pg_catalog.now(), outcome = 'accepted'
  where order_id = p_order and closed_at is null;
end $f$;

create or replace function public.provider_release_service_order(p_order uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $f$
declare v_uid uuid := (select auth.uid()); v_pid uuid; v_o public.orders%rowtype;
begin
  if v_uid is null then raise exception 'سجل الدخول الأول' using errcode = '28000'; end if;
  select id into v_pid from public.providers
  where user_id = v_uid and approved and active and not is_test;
  if v_pid is null then raise exception 'حسابك غير معتمد أو غير نشط' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'الطلب غير موجود' using errcode = 'P0002'; end if;
  if v_o.provider_id is distinct from v_pid then raise exception 'الطلب مش مسند إليك' using errcode = '42501'; end if;
  if v_o.status <> 'new' then raise exception 'الطلب مش في انتظار ردك' using errcode = '42501'; end if;
  update public.order_assignments set closed_at = pg_catalog.now(), outcome = 'declined'
  where order_id = p_order and closed_at is null;
  update public.orders set provider_id = null, updated_at = pg_catalog.now() where id = p_order;
  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (p_order, v_uid, 'new', 'new', 'الفني اعتذر عن الطلب');
  perform public.assign_service_order(p_order, 'declined');
end $f$;

grant execute on function public.provider_accept_service_order(uuid) to authenticated;
grant execute on function public.provider_release_service_order(uuid) to authenticated;

select cron.schedule('service-order-reassign', '* * * * *', $cron$select public.service_order_reassign_tick()$cron$);

-- A service order has no product name, so the bell line and the Telegram alert fell back to a bare
-- "محتاج تأكيد". Both now read the service item, and the technician's alert speaks about a service,
-- the address and the five minutes he has to answer.
create or replace function public.notify_provider_new_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_info text; v_name text; v_full text; v_tail text; v_room int;
begin
  if new.provider_id is null then return null; end if;
  if tg_op = 'UPDATE' and new.provider_id is not distinct from old.provider_id then return null; end if;
  v_name := nullif(new.product_name, '');
  if v_name is null and new.product_id is not null then
    select name into v_name from public.products where id = new.product_id;
  end if;
  if v_name is null and new.item_id is not null then
    select name into v_name from public.service_items where id = new.item_id;
  end if;
  v_tail := concat_ws(' · ',
    case when new.price_egp is not null then new.price_egp::text || ' ج.م' else null end,
    'محتاج تأكيد');
  -- notifications.info is capped at 40 characters. Shorten the name, never the amount or the ask.
  v_full := coalesce(v_name, '');
  v_room := greatest(0, 40 - char_length(v_tail) - 3);
  v_name := left(v_full, v_room);
  if char_length(v_name) < char_length(v_full) then
    v_name := nullif(btrim(regexp_replace(v_name, '[ ]+[^ ]*$', '')), '');
    if v_name is null or char_length(v_name) < 6 then
      v_name := left(v_full, v_room);
    end if;
  end if;
  v_info := left(nullif(concat_ws(' · ', nullif(v_name, ''), v_tail), ''), 40);
  insert into public.notifications(user_id, kind, ref_id, info)
  select p.user_id, 'provider_new_order', new.id, v_info
  from public.providers p
  where p.id = new.provider_id and p.user_id is not null and p.approved and p.active and not p.is_test;
  return null;
end $$;

create or replace function public.notify_telegram_alert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_chat bigint; v_ref text; v_name text; v_price numeric; v_qty int; v_pid int; v_item int; v_sector text;
        v_area text; v_go text; v_txt text;
begin
  if new.kind <> 'provider_new_order' then return null; end if;
  begin
    select chat_id into v_chat from public.provider_telegram where user_id = new.user_id and chat_id is not null;
    if v_chat is null then return null; end if;
    select o.ref, nullif(o.product_name, ''), o.price_egp, o.quantity, o.product_id, o.item_id, o.sector,
           nullif(pg_catalog.btrim(coalesce(o.address, '')), '')
      into v_ref, v_name, v_price, v_qty, v_pid, v_item, v_sector, v_area
      from public.orders o where o.id = new.ref_id;
    if v_name is null and v_pid is not null then select p.name into v_name from public.products p where p.id = v_pid; end if;
    if v_name is null and v_item is not null then select s.name into v_name from public.service_items s where s.id = v_item; end if;
    v_go := coalesce((select E'\nافتح وصلة وأكد الطلب: ' || pg_catalog.rtrim(value, '/') || '/?view=provider' from public.app_settings where key = 'site_url' and nullif(pg_catalog.btrim(value), '') is not null), E'\nافتح وصلة وأكد الطلب.');
    if v_sector in ('maintenance', 'car') then
      v_txt := 'طلب خدمة جديد محتاج تأكيد'
        || case when v_name is not null then E'\nالخدمة: ' || left(v_name, 80) else '' end
        || case when v_area is not null then E'\nالعنوان: ' || left(v_area, 80) else '' end
        || case when v_price is not null then E'\nالسعر: ' || v_price::text || ' ج.م' else E'\nالسعر: يتحدد بالاتفاق' end
        || case when v_ref is not null then E'\nرقم الطلب: ' || v_ref else '' end
        || E'\nعندك ٥ دقايق تقبل الطلب، وبعدها بيتحول لفني تاني.' || v_go;
    else
      v_txt := 'طلب جديد محتاج تأكيد'
        || case when v_name is not null then E'\nالمنتج: ' || left(v_name, 80) || case when coalesce(v_qty, 1) > 1 then ' × ' || v_qty::text else '' end else '' end
        || case when v_price is not null then E'\nالسعر: ' || v_price::text || ' ج.م' else '' end
        || case when v_ref is not null then E'\nرقم الطلب: ' || v_ref else '' end
        || v_go;
    end if;
    perform public.telegram_send_to(v_chat::text, v_txt);
  exception when others then
    null; -- an alert failure must never block an order or its notification
  end;
  return null;
end $$;
