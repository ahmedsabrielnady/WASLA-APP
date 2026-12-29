-- Rejecting a provider wrote a notification kind the check constraint never allowed, so the whole
-- UPDATE failed and an admin could not un-approve anyone. The kind is now allowed.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array[
  'change_request_declined','channel_health','clinic_followup','course_changed','custom_accepted',
  'custom_bought','custom_cancelled','custom_closed','custom_confirmed','custom_delivered','custom_new',
  'custom_out_for_delivery','custom_quoted','custom_refused','delivery_assigned','delivery_new',
  'delivery_status','doctor_note','lab_result_ready','lab_status','order_scheduled','order_status',
  'order_waiting','prescription_quote','prescription_quote_revised','provider_approved',
  'provider_new_order','provider_no_phone','provider_rejected','provider_signup','return_update',
  'session_cancelled','session_link','visit_summary_ready'
]::text[]));
