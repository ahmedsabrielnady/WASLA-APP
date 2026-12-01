-- wasla-test ONLY. Draft. Corrects 0001000: the proportional Wasla fee refund keeps currency precision (piasters), no rounding to whole pounds (that would be an owner financial choice), and successive returns on one order can never refund more than the paid delivery fee in total.
alter table public.return_requests alter column wasla_fee_refund_due_egp type numeric(10,2) using wasla_fee_refund_due_egp::numeric;
alter table public.return_requests alter column wasla_fee_refund_recorded_egp type numeric(10,2) using wasla_fee_refund_recorded_egp::numeric;

create or replace function public.merchant_inspect_return(p_return uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; o public.orders%rowtype; v_due integer; v_fee numeric; v_used numeric; v_share numeric;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'handed_over' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_note is not null and char_length(p_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into o from public.orders where id = r.order_id;
  if o.price_egp is null then raise exception 'سعر الطلب غير مسجل. تواصل مع خدمة العملاء' using errcode = '22023'; end if;
  v_due := pg_catalog.round(o.price_egp::numeric * r.qty / o.quantity)::integer;
  -- Wasla-funded refund of the ORIGINAL delivery fee, defect or non-conformity only, in proportion to the returned quantity,
  -- at piaster precision, capped so the returns on one order never refund more than the fee actually paid.
  if r.reason_kind = 'defect' then
    v_fee := public.return_paid_delivery_fee(r.order_id)::numeric;
    if v_fee > 0 then
      select coalesce(pg_catalog.sum(x.wasla_fee_refund_due_egp), 0) into v_used from public.return_requests x where x.order_id = r.order_id and x.id <> p_return;
      v_share := pg_catalog.round(v_fee * r.qty / o.quantity, 2);
      if v_share > v_fee - v_used then v_share := v_fee - v_used; end if;
      if v_share > 0 then update public.return_requests set wasla_fee_refund_due_egp = v_share where id = p_return; end if;
    end if;
  end if;
  update public.return_requests set status = 'inspected', refund_due_egp = v_due, updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'handed_over', 'inspected', p_note);
  perform public.return_notify(r.customer_id, p_return);
end $$;

drop function if exists public.staff_record_fee_refund(uuid, integer, text);
create or replace function public.staff_record_fee_refund(p_return uuid, p_amount numeric, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  if not public.is_staff() then raise exception 'للموظفين فقط' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
  if r.reason_kind <> 'defect' or r.wasla_fee_refund_due_egp is null then raise exception 'مفيش رد رسوم توصيل مستحق على المرتجع ده' using errcode = '22023'; end if;
  if r.wasla_fee_refund_recorded_egp is not null then raise exception 'رد الرسوم اتسجل قبل كده' using errcode = '22023'; end if;
  if r.status not in ('inspected','refund_recorded','refund_confirmed','closed') or (r.status = 'closed' and r.outcome is distinct from 'refunded') then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_amount is distinct from r.wasla_fee_refund_due_egp then raise exception 'المبلغ لازم يساوي رد الرسوم المستحق (%)', r.wasla_fee_refund_due_egp using errcode = '22023'; end if;
  update public.return_requests set wasla_fee_refund_recorded_egp = p_amount, wasla_fee_refund_recorded_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, r.status, 'وصلة سجلت رد رسوم التوصيل الأصلية ' || p_amount || ' جنيه من حسابها' || coalesce(': ' || v_note, ''));
  perform public.return_notify(r.customer_id, p_return);
end $$;
revoke all on function public.staff_record_fee_refund(uuid,numeric,text) from public, anon, authenticated;
grant execute on function public.staff_record_fee_refund(uuid,numeric,text) to authenticated;
