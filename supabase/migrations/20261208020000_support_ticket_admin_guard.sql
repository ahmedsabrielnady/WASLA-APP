-- An admin or staff account must not land in the customer support queue.
--
-- The owner's own admin account opened three real tickets while testing (SP-SQAA73, SP-GZCFVM,
-- SP-ITDWPP). They were indistinguishable from a customer's, they sat in the live queue as open,
-- and every one of them paged the owner on Telegram about a message he had written himself.
--
-- Blocking at the point of submission is the smaller, safer change: nothing new is stored, so no
-- later screen, count, alert or export can mistake a test for a customer, and there is no filter
-- that could hide a genuine ticket if a role were ever set wrong. The caller gets a plain reason.
create or replace function public.support_ticket_create(
  p_body text, p_order uuid default null, p_category text default 'other'
) returns table(out_id uuid, out_ref text)
language plpgsql security definer set search_path to ''
as $f$
declare
  v_uid uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''));
  v_cat text := coalesce(nullif(btrim(p_category), ''), 'other');
  v_role text;
  v_name text;
  v_order_ref text;
  v_order uuid := null;
  v_recent int;
  v_ref text;
  v_id uuid;
  v_try int := 0;
begin
  if v_uid is null then raise exception 'سجل الدخول أولًا' using errcode = '28000'; end if;

  -- Accounts that run the platform are not customers here.
  select role into v_role from public.profiles where id = v_uid;
  if v_role in ('admin', 'staff') then
    raise exception 'حساب الإدارة مش بيفتح تذاكر دعم. جرّب من حساب عميل.' using errcode = '42501';
  end if;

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
