-- Optional contact number for the courier on a delivery request. The customer gives it with explicit consent.
-- It is stored apart from the request, readable by the customer who gave it and staff, and sent only in the
-- assignment message to the courier the request is assigned to. The new-request broadcast never carries it.
create table if not exists public.delivery_request_contacts (
  request_id uuid primary key references public.delivery_requests(id) on delete cascade,
  phone text not null check (phone ~ '^\+?[0-9]{8,15}$'),
  consent_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.delivery_request_contacts enable row level security;
create policy delivery_contacts_owner_read on public.delivery_request_contacts for select to authenticated using (
  exists (select 1 from public.delivery_requests d where d.id = request_id and d.customer_id = (select auth.uid()))
);
create policy delivery_contacts_staff_read on public.delivery_request_contacts for select to authenticated using (public.is_staff());
grant select on public.delivery_request_contacts to authenticated;

create or replace function public.save_delivery_contact(p_request uuid, p_phone text, p_consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '[\s\-]', '', 'g');
begin
  if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode='42501'; end if;
  if v_phone = '' then return; end if;
  if p_consent is not true then raise exception 'لازم توافق على مشاركة رقمك مع المندوب' using errcode='42501'; end if;
  if v_phone !~ '^\+?[0-9]{8,15}$' then raise exception 'رقم التواصل غير صحيح' using errcode='22023'; end if;
  if not exists (select 1 from public.delivery_requests where id = p_request and customer_id = v_uid and status = 'new') then
    raise exception 'طلب التوصيل غير موجود أو لا يمكن تعديله' using errcode='42501'; end if;
  insert into public.delivery_request_contacts(request_id, phone, consent_at) values (p_request, v_phone, now())
  on conflict (request_id) do update set phone = excluded.phone, consent_at = excluded.consent_at;
end $$;
revoke execute on function public.save_delivery_contact(uuid, text, boolean) from public, anon;
grant execute on function public.save_delivery_contact(uuid, text, boolean) to authenticated;

-- Same retention as the delivery points: gone 30 days after the request ends.
create or replace function public.purge_expired_locations() returns integer language plpgsql security definer set search_path = '' as $$
declare n integer := 0; m integer;
begin
  delete from public.order_locations l using public.orders o where o.id = l.order_id and o.status in ('done','cancelled') and o.updated_at < now() - interval '30 days';
  get diagnostics m = row_count; n := n + m;
  delete from public.delivery_request_locations l using public.delivery_requests d where d.id = l.request_id and d.status in ('delivered','cancelled') and d.updated_at < now() - interval '30 days';
  get diagnostics m = row_count; n := n + m;
  delete from public.delivery_request_contacts c using public.delivery_requests d where d.id = c.request_id and d.status in ('delivered','cancelled') and d.updated_at < now() - interval '30 days';
  get diagnostics m = row_count; n := n + m;
  return n;
end $$;
revoke execute on function public.purge_expired_locations() from public, anon, authenticated;

create or replace function public.notify_delivery_dispatch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_txt text; v_fee text; v_go text; v_ph text; r record;
begin
  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, kind, ref_id) select id, 'delivery_new', new.id from public.profiles where role = 'admin';
  elsif new.courier_id is not null and new.courier_id is distinct from old.courier_id then
    insert into public.notifications(user_id, kind, ref_id) select user_id, 'delivery_assigned', new.id from public.providers where id = new.courier_id and user_id is not null;
  else
    return null;
  end if;

  -- Telegram is best effort: a failed alert must never block a delivery request or its notification rows.
  begin
    v_go := coalesce((select E'\nافتح توصيلاتي: ' || pg_catalog.rtrim(value, '/') || '/?view=provider' from public.app_settings where key = 'site_url' and nullif(pg_catalog.btrim(value), '') is not null), E'\nافتح وصلة وشوف توصيلاتي.');
    v_fee := case when new.courier_pay_egp is null then '' else E'\nأجرة المندوب: ' || new.courier_pay_egp::text || ' ج.م' end;
    v_txt := E'\nمن: ' || left(coalesce(new.pickup_address, ''), 80)
      || E'\nإلى: ' || left(coalesce(new.dropoff_address, ''), 80)
      || E'\nالمطلوب: ' || left(coalesce(new.what_to_deliver, ''), 80);
    if tg_op = 'INSERT' then
      for r in
        select pt.chat_id from public.provider_telegram pt
        join public.providers p on p.user_id = pt.user_id
        where p.kind = 'courier' and p.approved and p.active and pt.chat_id is not null
      loop
        perform public.telegram_send_to(r.chat_id::text, 'طلب توصيل جديد' || v_txt || v_fee || v_go);
      end loop;
      perform public.owner_telegram_send('طلب توصيل جديد' || v_txt || E'\nرسوم التوصيل: ' || coalesce(new.customer_fee_egp, 0)::text || ' ج.م' || v_fee);
    else
      -- The customer's contact number, only when they gave one with consent, and only to the assigned courier.
      v_ph := coalesce((select E'\nرقم للتواصل مع العميل: ' || c.phone from public.delivery_request_contacts c where c.request_id = new.id and c.consent_at is not null), '');
      for r in
        select pt.chat_id from public.provider_telegram pt
        join public.providers p on p.user_id = pt.user_id
        where p.id = new.courier_id and p.kind = 'courier' and p.approved and p.active and pt.chat_id is not null
      loop
        perform public.telegram_send_to(r.chat_id::text, 'اتسند لك طلب توصيل' || v_txt || v_ph || v_fee || v_go);
      end loop;
    end if;
  exception when others then
    null;
  end;
  return null;
end $$;
