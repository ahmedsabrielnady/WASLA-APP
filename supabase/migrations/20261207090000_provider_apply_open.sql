-- Open provider applications (Ahmed, 71939237: «ايوة فعل من غير كود دعوة، ولكن أنا أدخل أدي موافقة من عندي»).
-- A customer can ask to join as a technician without an invite code. Nothing becomes orderable from
-- the application alone: the founder still approves with a price, which creates the service item and
-- its coverage, and the coverage trigger opens the item.

alter table public.providers add column if not exists proposed_price_egp integer;
alter table public.providers drop constraint if exists providers_proposed_price_range;
alter table public.providers add constraint providers_proposed_price_range
  check (proposed_price_egp is null or (proposed_price_egp >= 0 and proposed_price_egp <= 10000000));

-- One provider row per account: a second application would create a second half-profile.
create unique index if not exists providers_user_id_key on public.providers (user_id);

create or replace function public.apply_provider(
  p_display_name text,
  p_specialty text,
  p_area text,
  p_price integer
) returns text
language plpgsql
security definer
set search_path to ''
as $f$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_name text := pg_catalog.btrim(coalesce(p_display_name, ''));
  v_spec text := pg_catalog.btrim(coalesce(p_specialty, ''));
  v_area text := pg_catalog.btrim(coalesce(p_area, ''));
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

  if pg_catalog.char_length(v_name) < 2 or pg_catalog.char_length(v_name) > 100 then
    raise exception 'الاسم مطلوب وبحد أقصى 100 حرف' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_spec) < 2 or pg_catalog.char_length(v_spec) > 120 then
    raise exception 'التخصص مطلوب' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_area) < 2 or pg_catalog.char_length(v_area) > 120 then
    raise exception 'منطقة التغطية مطلوبة' using errcode = '22023';
  end if;
  if p_price is not null and (p_price < 0 or p_price > 10000000) then
    raise exception 'السعر غير صالح' using errcode = '22023';
  end if;

  if exists (select 1 from public.providers where user_id = v_uid) then
    raise exception 'عندك طلب انضمام مسجل بالفعل' using errcode = '23505';
  end if;

  insert into public.providers (user_id, kind, display_name, specialty, area, approved, active, is_test, proposed_price_egp)
  values (v_uid, 'technician', v_name, v_spec, v_area, false, true, false, p_price);

  update public.profiles set role = 'technician' where id = v_uid;

  return 'technician';
end $f$;

revoke all on function public.apply_provider(text, text, text, integer) from public;
grant execute on function public.apply_provider(text, text, text, integer) to authenticated;

-- The founder hears about a new application on Telegram the moment it lands, not the next time he
-- opens the dashboard. Same owner route the custom-request and delivery alerts already use.
create or replace function public.provider_apply_alert_owner() returns trigger
language plpgsql
security definer
set search_path to ''
as $f$
begin
  if new.approved or new.is_test then
    return new;
  end if;
  perform public.owner_telegram_send(
    'طلب انضمام مقدم خدمة جديد' || E'\n'
    || 'الاسم: ' || coalesce(new.display_name, '') || E'\n'
    || 'التخصص: ' || coalesce(nullif(new.specialty, ''), 'مش مكتوب') || E'\n'
    || 'المنطقة: ' || coalesce(nullif(new.area, ''), 'مش مكتوبة') || E'\n'
    || 'السعر المقترح: ' || coalesce(new.proposed_price_egp::text, 'مش محدد') || ' ج.م'
  );
  return new;
exception when others then
  perform public.channel_send_failure('telegram', 'owner', 'provider-apply-alert', sqlerrm);
  return new;
end $f$;

drop trigger if exists providers_alert_owner_on_apply on public.providers;
create trigger providers_alert_owner_on_apply
after insert on public.providers
for each row execute function public.provider_apply_alert_owner();
