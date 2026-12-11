-- Clinic booking live: public weekly hours, and the two functions the booking flow needs.
--
-- The clinic page shows approved doctors with their weekly hours to anyone (signed-out included), so the hours
-- need a read path that does not require a session and does not expose the providers table.
create or replace function public.clinic_doctor_hours()
returns table(provider_id uuid, weekday integer, start_time time without time zone, end_time time without time zone, slot_minutes integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select s.provider_id, s.weekday, s.start_time, s.end_time, s.slot_minutes
  from public.provider_schedules s
  join public.providers p on p.id = s.provider_id
  where s.active
    and p.kind = 'doctor'
    and p.approved
    and p.active
    and not p.is_test
  order by s.provider_id, s.weekday, s.start_time;
$function$;

revoke all on function public.clinic_doctor_hours() from public;
grant execute on function public.clinic_doctor_hours() to anon, authenticated;

-- A signed-in patient books the slot; the doctor confirms and finishes his own appointments.
-- Both stay closed to anonymous callers: a booking needs a patient identity, and a status change needs the doctor.
revoke all on function public.book_clinic_slot(uuid, timestamp with time zone, text, text) from public, anon;
grant execute on function public.book_clinic_slot(uuid, timestamp with time zone, text, text) to authenticated;
revoke all on function public.doctor_set_appointment_status(uuid, text, text) from public, anon;
grant execute on function public.doctor_set_appointment_status(uuid, text, text) to authenticated;

-- Same booking body on both backends: the price comes from the clinic service item, and a doctor needs no fee to be
-- bookable (there is no clinic fee surface). TEST used to require a per-doctor fee, which production never had.
create or replace function public.book_clinic_slot(p_provider uuid, p_at timestamp with time zone, p_notes text DEFAULT NULL::text, p_source text DEFAULT 'web'::text)
returns table(out_order_id uuid, out_ref text, out_price_egp integer, out_scheduled_at timestamp with time zone)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_item public.service_items%rowtype;
  v_id uuid;
  v_ref text;
  v_recent integer;
  v_src text := case when p_source in ('web','app') then p_source else 'web' end;
begin
  if v_uid is null then
    raise exception 'سجل دخولك الأول' using errcode = '28000';
  end if;

  if not (
    exists (select 1 from public.consents where user_id = v_uid and kind = 'terms')
    and exists (select 1 from public.consents where user_id = v_uid and kind = 'privacy')
  ) then
    raise exception 'لازم توافق على الشروط وسياسة الخصوصية الأول' using errcode = '42501';
  end if;

  select count(*) into v_recent
  from public.orders
  where customer_id = v_uid
    and created_at > pg_catalog.now() - interval '10 minutes';

  if v_recent >= 5 then
    raise exception 'طلبات كتير في وقت قصير، استنى شوية' using errcode = '53400';
  end if;

  if not exists (
    select 1
    from public.providers
    where id = p_provider
      and kind = 'doctor'
      and approved = true
      and active = true
      and is_test = false
  ) then
    raise exception 'الدكتور ده مش متاح للحجز' using errcode = '22023';
  end if;

  select * into v_item
  from public.service_items
  where sector = 'clinic' and active
  order by id
  limit 1;

  if not found then
    raise exception 'خدمة الكشف مش متاحة' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.clinic_available_slots(p_provider, (p_at at time zone 'Africa/Cairo')::date) s
    where s.slot = p_at
  ) then
    raise exception 'الموعد ده مش متاح، اختار موعد تاني' using errcode = '22023';
  end if;

  insert into public.orders (
    customer_id,provider_id,sector,item_id,address,notes,price_egp,
    deposit_egp,source,scheduled_at
  )
  values (
    v_uid,p_provider,'clinic',v_item.id,'في العيادة',
    nullif(pg_catalog.btrim(coalesce(p_notes,'')),''),
    v_item.price_egp,0,v_src,p_at
  )
  returning id,ref into v_id,v_ref;

  insert into public.order_events (
    order_id,actor_id,from_status,to_status,note
  )
  values (v_id,v_uid,null,'new','تم حجز موعد العيادة');

  return query select v_id,v_ref,v_item.price_egp,p_at;

exception
  when unique_violation then
    raise exception 'الموعد اتحجز قبل ما تخلص، اختار موعد تاني' using errcode='23505';
end;
$function$;

revoke all on function public.book_clinic_slot(uuid, timestamp with time zone, text, text) from public, anon;
grant execute on function public.book_clinic_slot(uuid, timestamp with time zone, text, text) to authenticated;
