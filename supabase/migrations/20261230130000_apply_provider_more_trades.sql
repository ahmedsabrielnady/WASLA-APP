-- The home page lists nine sections; the join form could only take five kinds of work, so a nursing
-- centre, a car workshop or a courier had no way in. One entry point now takes the trade, and the row it
-- writes keeps the kind the rest of the app already understands: technicians for the trades (nursing and
-- cars included) and courier for delivery.
create or replace function public.apply_provider_trade(
  p_kind text,
  p_display_name text,
  p_specialty text,
  p_area text,
  p_price integer default null
) returns text
language plpgsql security definer set search_path to '' as $f$
declare v_uid uuid := auth.uid(); v_kind text := pg_catalog.btrim(coalesce(p_kind, '')); v_name text := pg_catalog.btrim(coalesce(p_display_name, ''));
        v_spec text := pg_catalog.btrim(coalesce(p_specialty, '')); v_area text := pg_catalog.btrim(coalesce(p_area, ''));
begin
  if v_uid is null then raise exception 'سجل الدخول أولًا' using errcode = '28000'; end if;
  if v_kind not in ('technician', 'courier') then raise exception 'نوع مقدم الخدمة غير معروف' using errcode = '22023'; end if;
  if pg_catalog.char_length(v_name) < 2 or pg_catalog.char_length(v_name) > 60 then raise exception 'الاسم مطلوب' using errcode = '22023'; end if;
  if pg_catalog.char_length(v_spec) < 2 or pg_catalog.char_length(v_spec) > 120 then raise exception 'التخصص مطلوب' using errcode = '22023'; end if;
  if pg_catalog.char_length(v_area) < 2 or pg_catalog.char_length(v_area) > 120 then raise exception 'منطقة التغطية مطلوبة' using errcode = '22023'; end if;
  if p_price is not null and (p_price < 0 or p_price > 10000000) then raise exception 'السعر غير صالح' using errcode = '22023'; end if;
  if exists (select 1 from public.providers where user_id = v_uid) then
    raise exception 'عندك طلب انضمام مسجل بالفعل' using errcode = '23505';
  end if;

  insert into public.providers (user_id, kind, display_name, specialty, area, approved, active, is_test, proposed_price_egp)
  values (v_uid, v_kind, v_name, v_spec, v_area, false, true, false, p_price);

  update public.profiles set role = v_kind where id = v_uid;
  return v_kind;
end $f$;

revoke all on function public.apply_provider_trade(text, text, text, text, integer) from public;
grant execute on function public.apply_provider_trade(text, text, text, text, integer) to authenticated;
