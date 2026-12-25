-- notifications.kind CHECK must allow every kind the code writes.
-- PROD had 9 kinds, TEST had 24, and neither had the custom_<status> kinds that
-- custom_request_notify_customer writes, nor (on PROD) 'return_update'.
-- This applies ONE identical list to both environments: the union of PROD's kinds, TEST's kinds,
-- and every kind the migrated functions write. Additive only: no kind is removed, no row is touched.

begin;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array[
  -- kinds PROD already used
  'provider_approved','provider_signup','provider_no_phone','order_status','provider_new_order',
  'order_waiting','custom_new','channel_health',
  -- kinds TEST already used
  'doctor_note','session_cancelled','course_changed','visit_summary_ready','order_scheduled',
  'delivery_new','lab_result_ready','custom_accepted','prescription_quote_revised',
  'change_request_declined','lab_status','prescription_quote','delivery_status','custom_cancelled',
  'custom_quoted','session_link','delivery_assigned','return_update',
  -- kinds the returns / custom-request code writes on a status change
  'custom_confirmed','custom_bought','custom_out_for_delivery','custom_delivered','custom_closed','custom_refused'
]));

commit;
