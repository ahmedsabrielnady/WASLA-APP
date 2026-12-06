-- «مش لاقي حاجتي» on /support: a signed-in user writes a short problem, gets a follow-up number (SP-XXXXXX),
-- and the platform owner receives the full text on Telegram through public.owner_telegram_send().
-- The user can read only their own tickets. Replies are manual, so there is no message thread here.

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  user_name text not null default '',
  order_id uuid references public.orders(id) on delete set null,
  order_ref text,
  category text not null default 'other'
    check (category in ('where','cancel','return','fees','merchant','payment','other')),
  body text not null check (char_length(body) between 5 and 1000),
  status text not null default 'open' check (status in ('open','answered','closed')),
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists support_tickets_user_created on public.support_tickets (user_id, created_at desc);
create index if not exists support_tickets_order on public.support_tickets (order_id);

alter table public.support_tickets enable row level security;
revoke all on public.support_tickets from anon, authenticated;
grant select on public.support_tickets to authenticated;
drop policy if exists support_tickets_own_read on public.support_tickets;
create policy support_tickets_own_read on public.support_tickets
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.support_ticket_alert_text(
  p_ref text, p_name text, p_order_ref text, p_category text, p_body text
) returns text language sql immutable as $f$
  select 'رسالة جديدة لخدمة العملاء' || E'\n'
      || 'رقم المتابعة: ' || coalesce(p_ref, '') || E'\n'
      || 'الاسم: ' || coalesce(nullif(p_name, ''), 'من غير اسم') || E'\n'
      || 'الطلب: ' || coalesce(nullif(p_order_ref, ''), 'مفيش طلب محدد') || E'\n'
      || 'النوع: ' || case p_category
           when 'where' then 'فين طلبي' when 'cancel' then 'إلغاء طلب' when 'return' then 'مرتجع'
           when 'fees' then 'رسوم التوصيل' when 'merchant' then 'التاجر مش بيرد'
           when 'payment' then 'الدفع' else 'تاني' end || E'\n'
      || 'الرسالة: ' || coalesce(p_body, '')
$f$;

create or replace function public.support_ticket_create(
  p_body text, p_order uuid default null, p_category text default 'other'
) returns table(out_id uuid, out_ref text)
language plpgsql security definer set search_path to ''
as $f$
declare
  v_uid uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''));
  v_cat text := coalesce(nullif(btrim(p_category), ''), 'other');
  v_name text;
  v_order_ref text;
  v_order uuid := null;
  v_recent int;
  v_ref text;
  v_id uuid;
  v_try int := 0;
begin
  if v_uid is null then raise exception 'سجل الدخول أولًا' using errcode = '28000'; end if;
  if v_cat not in ('where','cancel','return','fees','merchant','payment','other') then v_cat := 'other'; end if;
  if char_length(v_body) < 5 then raise exception 'اكتب مشكلتك في كام كلمة على الأقل' using errcode = '22023'; end if;
  if char_length(v_body) > 1000 then raise exception 'الرسالة طويلة. اختصرها في ١٠٠٠ حرف' using errcode = '22023'; end if;

  select count(*) into v_recent from public.support_tickets
   where user_id = v_uid and created_at > now() - interval '1 hour';
  if v_recent >= 5 then raise exception 'بعتّ كذا رسالة في ساعة. استنى شوية ونرد عليك' using errcode = '54000'; end if;

  -- An order is attached only when it is this user's own.
  if p_order is not null then
    select o.id, o.ref into v_order, v_order_ref from public.orders o
     where o.id = p_order and o.customer_id = v_uid;
  end if;

  select coalesce(nullif(btrim(full_name), ''), '') into v_name from public.profiles where id = v_uid;

  loop
    v_ref := 'SP-' || upper(substr(translate(encode(extensions.gen_random_bytes(8), 'base64'), '+/=OIl01', 'XYZ'), 1, 6));
    exit when not exists (select 1 from public.support_tickets where ref = v_ref);
    v_try := v_try + 1;
    if v_try > 8 then raise exception 'تعذر إنشاء رقم المتابعة. حاول تاني' using errcode = '55000'; end if;
  end loop;

  insert into public.support_tickets (ref, user_id, user_name, order_id, order_ref, category, body)
  values (v_ref, v_uid, coalesce(v_name, ''), v_order, v_order_ref, v_cat, v_body)
  returning id into v_id;

  return query select v_id, v_ref;
end $f$;

revoke all on function public.support_ticket_create(text, uuid, text) from public, anon;
grant execute on function public.support_ticket_create(text, uuid, text) to authenticated;

create or replace function public.support_tickets_alert_owner() returns trigger
language plpgsql security definer set search_path to ''
as $f$
begin
  perform public.owner_telegram_send(public.support_ticket_alert_text(
    new.ref, new.user_name, new.order_ref, new.category, new.body));
  return new;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'support-ticket-alert', sqlerrm);
  return new;
end $f$;
revoke all on function public.support_tickets_alert_owner() from public, anon, authenticated;

drop trigger if exists support_tickets_alert_owner on public.support_tickets;
create trigger support_tickets_alert_owner after insert on public.support_tickets
for each row execute function public.support_tickets_alert_owner();

-- Owner closes the loop: marks a ticket answered or closed. Admin only.
create or replace function public.support_ticket_set_status(p_ref text, p_status text)
returns void language plpgsql security definer set search_path to ''
as $f$
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin') then
    raise exception 'غير مسموح' using errcode = '42501';
  end if;
  if p_status not in ('open','answered','closed') then raise exception 'حالة غير صحيحة' using errcode = '22023'; end if;
  update public.support_tickets
     set status = p_status, answered_at = case when p_status = 'open' then null else coalesce(answered_at, now()) end
   where ref = p_ref;
end $f$;
revoke all on function public.support_ticket_set_status(text, text) from public, anon;
grant execute on function public.support_ticket_set_status(text, text) to authenticated;
