-- notifications_kind_check must allow every kind the platform actually writes.
-- An earlier rebuild built the list from the kinds already present in the table, which silently dropped
-- the delivery kinds: any delivery request then failed on its notification row, and orders_auto_dispatch
-- swallows that error, so a merchant's order would never reach a courier.
-- This list is the client's notification vocabulary plus the kinds written by database triggers.

do $do$
declare v_def text; v_kinds text[]; v_all text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check';
  if v_def is not null then
    v_kinds := array(select distinct m[1] from regexp_matches(v_def, '''([a-z_]+)''', 'g') m);
  else
    v_kinds := array[]::text[];
  end if;
  v_all := array[
    'provider_signup','provider_approved','provider_rejected','provider_new_order',
    'order_status','order_scheduled','order_unassigned','order_waiting',
    'delivery_new','delivery_assigned','delivery_status',
    'change_request_applied','change_request_declined',
    'prescription_quote','prescription_quote_revised',
    'session_cancelled','session_link','course_changed',
    'doctor_note','lab_status','lab_result_ready','return_update',
    'channel_health',
    'custom_status','custom_new','custom_quoted','custom_accepted','custom_confirmed',
    'custom_bought','custom_out_for_delivery','custom_delivered','custom_closed',
    'custom_cancelled','custom_refused'
  ];
  v_all := v_all || v_kinds || array(select distinct kind from public.notifications);
  v_all := array(select distinct unnest(v_all) order by 1);
  if v_def is not null then
    execute 'alter table public.notifications drop constraint notifications_kind_check';
  end if;
  execute format('alter table public.notifications add constraint notifications_kind_check check (kind in (%s))',
                 (select string_agg(quote_literal(k), ',') from unnest(v_all) k));
end $do$;
