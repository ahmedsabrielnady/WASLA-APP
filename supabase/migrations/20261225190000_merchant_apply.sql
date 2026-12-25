-- A shop signs up from the same /join page as a clinic, a teacher and a technician (Ahmed, 25 Dec:
-- «ضيف نوع تاجر»). Same shape as apply_provider_teacher: a providers row that is not approved, the founder
-- approves it from the same admin screen, and the shop stays invisible to customers until then.
-- Nothing here can publish a shop: providers_public_read, the store_public view and merchant_is_sellable all
-- require approved = true, and merchant_add_product refuses an unapproved merchant, so an application is a
-- request and never a listing.
-- The category is one of the two shelves the site already has, because the founder's approval screen and the
-- sector pages read that word: سوبر ماركت or تسوق.

create or replace function public.apply_provider_merchant(
  p_display_name text,
  p_specialty text,
  p_area text
) returns text
language plpgsql
security definer
set search_path to ''
as $f$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_name text := pg_catalog.btrim(coalesce(p_display_name, ''));
  v_specialty text := pg_catalog.btrim(coalesce(p_specialty, ''));
  v_area text := pg_catalog.btrim(coalesce(p_area, ''));
  v_provider uuid;
begin
  if v_uid is null then
    raise exception 'سجل دخولك الأول' using errcode = '28000';
  end if;

  select role into v_role from public.profiles where id = v_uid;
  if v_role is null then
    raise exception 'ملف الحساب غير موجود' using errcode = 'P0002';
  end if;
  if v_role <> 'customer' then
    raise exception 'طلب الانضمام متاح لحساب عميل' using errcode = '42501';
  end if;

  if pg_catalog.char_length(v_name) < 2 or pg_catalog.char_length(v_name) > 60 then
    raise exception 'اسم المحل مطلوب وبحد أقصى 60 حرف' using errcode = '22023';
  end if;
  if v_specialty not in ('سوبر ماركت', 'تسوق') then
    raise exception 'اختار قسم المحل' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_area) < 2 or pg_catalog.char_length(v_area) > 120 then
    raise exception 'منطقة المحل مطلوبة' using errcode = '22023';
  end if;

  if exists (select 1 from public.providers where user_id = v_uid) then
    raise exception 'عندك طلب انضمام مسجل بالفعل' using errcode = '23505';
  end if;

  insert into public.providers (user_id, kind, display_name, specialty, area, approved, active, is_test)
  values (v_uid, 'merchant', v_name, v_specialty, v_area, false, true, false)
  returning id into v_provider;

  update public.providers
     set slug = 't-' || pg_catalog.substr(pg_catalog.replace(v_provider::text, '-', ''), 1, 8)
   where id = v_provider;

  update public.profiles set role = 'merchant' where id = v_uid;

  return 'merchant';
end
$f$;

revoke all on function public.apply_provider_merchant(text, text, text) from public;
grant execute on function public.apply_provider_merchant(text, text, text) to authenticated;
