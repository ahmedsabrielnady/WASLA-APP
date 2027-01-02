-- Clinic: the order must carry the fee the patient was shown, and a visit must never
-- close without a recorded outcome.
--
-- 1) book_clinic_slot copied service_items.price_egp onto the order. That row's price is
--    null, so every new clinic booking stored price_egp = null even though the screen
--    showed the doctor's fee (providers.clinic_fee_egp). With a null price the commission
--    function stops at a zero base, and there is no record of the agreed fee at all.
--    The booking now records providers.clinic_fee_egp, falling back to the service item.
--
-- 2) clinic_staff_set_status tried to record a visit outcome through
--    doctor_record_visit_outcome, which requires the caller to be the doctor, and then
--    swallowed the failure. A reception account could therefore close an appointment as
--    done with no visit_outcomes row and no trace of the gap. The staff path now writes
--    the outcome itself (none_performed = true) and says so in the order timeline; if that
--    write fails the close fails loudly.

create or replace function public.book_clinic_slot(p_provider uuid, p_at timestamp with time zone, p_notes text default null, p_source text default 'web')
returns table(out_order_id uuid, out_ref text, out_price_egp integer, out_scheduled_at timestamp with time zone)
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_item public.service_items%rowtype;
  v_id uuid;
  v_ref text;
  v_recent integer;
  v_src text := case when p_source in ('web','app') then p_source else 'web' end;
  v_price integer;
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

  -- The patient sees the doctor's own fee on the booking form; record that number.
  v_price := coalesce(
    (select p.clinic_fee_egp from public.providers p where p.id = p_provider and p.clinic_fee_egp is not null),
    v_item.price_egp
  );

  insert into public.orders (
    customer_id,provider_id,sector,item_id,address,notes,price_egp,
    deposit_egp,source,scheduled_at
  )
  values (
    v_uid,p_provider,'clinic',v_item.id,'في العيادة',
    nullif(pg_catalog.btrim(coalesce(p_notes,'')),''),
    v_price,0,v_src,p_at
  )
  returning id,ref into v_id,v_ref;

  insert into public.order_events (
    order_id,actor_id,from_status,to_status,note
  )
  values (v_id,v_uid,null,'new','تم حجز موعد العيادة');

  return query select v_id,v_ref,v_price,p_at;

exception
  when unique_violation then
    raise exception 'الموعد اتحجز قبل ما تخلص، اختار موعد تاني' using errcode='23505';
end;
$fn$;

create or replace function public.clinic_staff_set_status(p_order uuid, p_to text)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_provider uuid := public.clinic_staff_of(auth.uid());
  v_status text;
  v_note text := 'تم تحديث الطابور من سكرتيرة العيادة';
  v_written uuid;
begin
  if v_provider is null then
    raise exception 'الحساب ده مش سكرتيرة عيادة' using errcode = '42501';
  end if;

  select o.status into v_status from public.orders o
  where o.id = p_order and o.provider_id = v_provider and o.sector = 'clinic';

  if v_status is null then
    raise exception 'الزيارة مش موجودة' using errcode = '22023';
  end if;

  if p_to not in ('confirmed', 'in_progress', 'done', 'cancelled') then
    raise exception 'الحالة غير صالحة' using errcode = '22023';
  end if;

  if p_to = 'done' then
    -- The reception account is not the doctor, so it records the visit as "no procedures
    -- recorded" instead of signing as the doctor, and the timeline says who closed it.
    insert into public.visit_outcomes (order_id, doctor_id, none_performed)
    values (p_order, v_provider, true)
    on conflict (order_id) do nothing
    returning order_id into v_written;

    if v_written is not null then
      v_note := 'الزيارة اتقفلت من السكرتيرة من غير تسجيل إجراءات';
    end if;
  end if;

  update public.orders set status = p_to, updated_at = pg_catalog.now() where id = p_order;

  insert into public.order_events (order_id, actor_id, from_status, to_status, note)
  values (p_order, auth.uid(), v_status, p_to, v_note);
end;
$fn$;
