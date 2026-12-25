-- Migration: PROD unification, group D. Move 7 TEST-only functions to PROD, plus their trigger and cron.
-- Owner decision 2026-12-25 20:02 EET: these serve objects already on PROD (return tables, provider base
-- locations, the WhatsApp channel), so they belong on PROD. Everything else TEST-only stays on TEST.

begin;

-- return_sweep_overdue: nags the owner about return requests that have been sitting too long
CREATE OR REPLACE FUNCTION public.return_sweep_overdue()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record; n integer := 0;
begin
  for r in select id, status, customer_id from public.return_requests where status in ('requested','under_review') and merchant_due_at < pg_catalog.now() for update skip locked loop
    update public.return_requests set status = 'escalated', prev_status = r.status, escalation_reason = 'merchant_late', updated_at = pg_catalog.now() where id = r.id;
    perform public.return_log(r.id, r.status, 'escalated', 'تصعيد تلقائي: التاجر ما ردش في المدة المستهدفة');
    perform public.return_notify(r.customer_id, r.id);
    perform public.return_notify_staff(r.id);
    n := n + 1;
  end loop;
  for r in select id from public.return_requests where status = 'refund_recorded' and referred_at is null and refund_recorded_at < pg_catalog.now() - pg_catalog.make_interval(days => public.return_cfg('returns_confirm_days','7')::integer) for update skip locked loop
    update public.return_requests set referred_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = r.id;
    perform public.return_log(r.id, 'refund_recorded', 'refund_recorded', 'اتحال للدعم: العميل ما أكدش استلام المبلغ');
    perform public.return_notify_staff(r.id);
    n := n + 1;
  end loop;
  -- Internal alert before the legal week runs out (alert only, no status change). Defect: the executive regulation art. 16 counts one week from the day the
  -- consumer approached the supplier, so we count from the request. Change of mind: art. 40 counts 7 days from the day the item is returned, so we count from the handover.
  for r in select rr.id, rr.status from public.return_requests rr
    where rr.status in ('approved','handed_over','inspected') and rr.internal_alert_at is null
      and ((rr.reason_kind = 'defect' and rr.created_at < pg_catalog.now() - pg_catalog.make_interval(days => public.return_cfg('returns_alert_defect_days','5')::integer))
        or (rr.reason_kind = 'change_of_mind' and exists (select 1 from public.return_events e where e.return_id = rr.id and e.to_status = 'handed_over' and e.created_at < pg_catalog.now() - pg_catalog.make_interval(days => public.return_cfg('returns_alert_days','6')::integer))))
    for update of rr skip locked loop
    update public.return_requests set internal_alert_at = pg_catalog.now() where id = r.id;
    perform public.return_log(r.id, r.status, r.status, 'تنبيه داخلي: قربت مهلة الأسبوع المنصوص عليها ولسه مفيش رد مسجل. ده تنبيه من وصلة ومش بيغير أي مدة قانونية.');
    perform public.return_notify_staff(r.id);
    n := n + 1;
  end loop;
  -- Wasla fee refund recorded but the customer has neither confirmed nor disputed it: alert support, never close or assume receipt.
  for r in select id from public.return_requests
    where wasla_fee_refund_due_egp is not null and wasla_fee_refund_recorded_egp is not null
      and wasla_fee_refund_confirmed_at is null and wasla_fee_refund_disputed_at is null and wasla_fee_alert_at is null
      and status in ('inspected','refund_recorded','refund_confirmed')
      and wasla_fee_refund_recorded_at < pg_catalog.now() - pg_catalog.make_interval(days => public.return_cfg('returns_confirm_days','7')::integer)
    for update skip locked loop
    update public.return_requests set wasla_fee_alert_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = r.id;
    perform public.return_log(r.id, 'refund_recorded', 'refund_recorded', 'تنبيه داخلي: رد رسوم التوصيل مسجل والعميل ما أكدش استلامه ولا اعترض. تسجيل الدعم مش إثبات استلام، والدعم لازم يتابع.');
    perform public.return_notify_staff(r.id);
    n := n + 1;
  end loop;
  return n;
end $function$;

-- provider_set_base_location: a provider sets their own base location (used by nearest-provider routing)
CREATE OR REPLACE FUNCTION public.provider_set_base_location(p_area text, p_lat double precision DEFAULT NULL::double precision, p_lng double precision DEFAULT NULL::double precision)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_me uuid; v_area text := nullif(pg_catalog.btrim(coalesce(p_area, '')), '');
begin
  select id into v_me from public.providers where user_id = (select auth.uid()) and kind in ('technician','merchant') and approved and active and not is_test;
  if v_me is null then raise exception 'متاح للفنيين والتجار المعتمدين فقط' using errcode='42501'; end if;
  if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    raise exception 'الموقع غير صحيح' using errcode='22023'; end if;
  if v_area is not null and not exists (select 1 from public.delivery_areas where name = v_area and active) then
    raise exception 'المنطقة غير موجودة' using errcode='22023'; end if;
  if v_area is null and p_lat is null then raise exception 'اختر منطقتك أو حدد موقعك' using errcode='22023'; end if;
  insert into public.provider_base_locations(provider_id, area_name, lat, lng) values (v_me, v_area, p_lat, p_lng)
  on conflict (provider_id) do update set area_name = excluded.area_name, lat = excluded.lat, lng = excluded.lng, updated_at = pg_catalog.now();
end $function$;

-- admin_set_provider_base_location: the founder sets a provider base location
CREATE OR REPLACE FUNCTION public.admin_set_provider_base_location(p_provider_id uuid, p_area text, p_lat double precision DEFAULT NULL::double precision, p_lng double precision DEFAULT NULL::double precision)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_area text := nullif(pg_catalog.btrim(coalesce(p_area, '')), '');
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid and role = 'admin') then
    raise exception 'هذه العملية مخصصة للمؤسس فقط' using errcode='42501'; end if;
  if not exists (select 1 from public.providers where id = p_provider_id and kind in ('technician','merchant')) then
    raise exception 'مقدم الخدمة غير موجود أو نوعه غير مناسب' using errcode='P0002'; end if;
  if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    raise exception 'الموقع غير صحيح' using errcode='22023'; end if;
  if v_area is not null and not exists (select 1 from public.delivery_areas where name = v_area and active) then
    raise exception 'المنطقة غير موجودة' using errcode='22023'; end if;
  if v_area is null and p_lat is null then raise exception 'اختر المنطقة أو حدد الموقع' using errcode='22023'; end if;
  insert into public.provider_base_locations(provider_id, area_name, lat, lng) values (p_provider_id, v_area, p_lat, p_lng)
  on conflict (provider_id) do update set area_name = excluded.area_name, lat = excluded.lat, lng = excluded.lng, updated_at = pg_catalog.now();
end $function$;

-- providers_block_agency_kind: trigger guard: a provider row cannot be kind agency
CREATE OR REPLACE FUNCTION public.providers_block_agency_kind()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if lower(coalesce(new.kind, '')) = 'agency' then
    raise exception 'الوكالات مش مقدم خدمة قابل للطلب' using errcode = '42501';
  end if;
  return new;
end $function$;

-- whatsapp_issue_code: issues a WhatsApp verification code for a phone
CREATE OR REPLACE FUNCTION public.whatsapp_issue_code(p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_code text;
  v_recent int;
  v_hour int;
  v_global int;
begin
  if v_phone !~ '^[1-9][0-9]{9,14}$' then
    raise exception 'رقم غير صحيح' using errcode = '22023';
  end if;
  select count(*) into v_recent from public.whatsapp_verification_codes c
   where c.phone = v_phone and c.created_at > now() - interval '60 seconds';
  if v_recent > 0 then
    raise exception 'انتظر دقيقة قبل طلب كود جديد' using errcode = '54000';
  end if;
  select count(*) into v_hour from public.whatsapp_verification_codes c
   where c.phone = v_phone and c.created_at > now() - interval '1 hour';
  if v_hour >= 3 then
    raise exception 'محاولات كثيرة على هذا الرقم. جرب بعد ساعة' using errcode = '54000';
  end if;
  select count(*) into v_global from public.whatsapp_verification_codes c
   where c.created_at > now() - interval '24 hours';
  if v_global >= 500 then
    raise exception 'الخدمة مشغولة حاليًا. جرب بعد قليل' using errcode = '54000';
  end if;
  v_code := pg_catalog.lpad((1 + floor(random() * 900000))::int::text, 6, '0');
  insert into public.whatsapp_verification_codes(phone, code_hash, expires_at)
  values (v_phone, pg_catalog.encode(extensions.digest(v_code, 'sha256'), 'hex'), now() + interval '10 minutes');
  return jsonb_build_object('phone', v_phone, 'code', v_code, 'expires_in_seconds', 600);
end $function$;

-- whatsapp_confirm_code: confirms a WhatsApp verification code
CREATE OR REPLACE FUNCTION public.whatsapp_confirm_code(p_phone text, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_code text := pg_catalog.btrim(coalesce(p_code, ''));
  v_row public.whatsapp_verification_codes;
begin
  select * into v_row from public.whatsapp_verification_codes c
   where c.phone = v_phone and c.consumed_at is null
   order by c.created_at desc limit 1;
  if v_row.id is null then return jsonb_build_object('ok', false, 'reason', 'no_code'); end if;
  if v_row.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if v_row.attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'too_many_attempts'); end if;
  if v_row.code_hash <> pg_catalog.encode(extensions.digest(v_code, 'sha256'), 'hex') then
    update public.whatsapp_verification_codes set attempts = attempts + 1 where id = v_row.id;
    return jsonb_build_object('ok', false, 'reason', 'wrong_code');
  end if;
  update public.whatsapp_verification_codes set consumed_at = now() where id = v_row.id;
  insert into public.verified_phones(phone, method) values (v_phone, 'whatsapp')
  on conflict (phone) do update set verified_at = now(), method = 'whatsapp';
  return jsonb_build_object('ok', true, 'phone', v_phone);
end $function$;

-- whatsapp_is_verified: checks whether a phone is verified on WhatsApp
CREATE OR REPLACE FUNCTION public.whatsapp_is_verified(p_phone text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.verified_phones v
     where v.phone = pg_catalog.regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')
  ) $function$;

-- whatsapp_prune_codes: housekeeping for expired verification codes
CREATE OR REPLACE FUNCTION public.whatsapp_prune_codes()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with gone as (delete from public.whatsapp_verification_codes where created_at < now() - interval '2 days' returning 1)
  select count(*)::int from gone $function$;

-- integrity guard: an agency is not an orderable provider
do $$ begin if not exists (select 1 from pg_trigger where tgname='providers_block_agency_kind' and tgrelid='public.providers'::regclass) then CREATE TRIGGER providers_block_agency_kind BEFORE INSERT OR UPDATE ON public.providers FOR EACH ROW EXECUTE FUNCTION providers_block_agency_kind(); end if; end $$;

-- overdue-return sweep, same cadence as TEST
select cron.schedule('returns-sweep', '*/15 * * * *', 'select public.return_sweep_overdue()');

commit;
