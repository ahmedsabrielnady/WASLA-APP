-- wasla-test ONLY. Rolls back 20261130000500_returns.sql. Drops returns data; take a backup first if rows exist.
select cron.unschedule('returns-sweep') where exists (select 1 from cron.job where jobname = 'returns-sweep');
drop function if exists public.list_returns(), public.return_sweep_overdue(), public.staff_resolve_return(uuid,text,text), public.customer_confirm_return_refund(uuid,boolean,text), public.merchant_record_return_refund(uuid,integer), public.merchant_inspect_return(uuid,text), public.merchant_mark_return_received(uuid), public.customer_cancel_return(uuid), public.customer_dispute_return(uuid,text), public.merchant_review_return(uuid,text,text,text,text), public.merchant_start_return_review(uuid), public.return_load_for_customer(uuid), public.return_load_for_merchant(uuid), public.customer_request_return(uuid,integer,text,text), public.return_notify_staff(uuid), public.return_notify(uuid,uuid), public.return_log(uuid,text,text,text), public.return_cfg(text,text);
delete from public.notifications where kind = 'return_update';
drop table if exists public.return_events;
drop table if exists public.return_requests;
drop function if exists public.return_events_immutable();
delete from public.app_settings where key in ('returns_defect_days','returns_mind_days','returns_merchant_hours','returns_confirm_days','returns_mind_shipping');
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid='public.notifications'::regclass and contype='c' and pg_get_constraintdef(oid) like '%order_status%';
  if c is not null then execute format('alter table public.notifications drop constraint %I', c); end if;
  alter table public.notifications add constraint notifications_kind_check check (kind = any (array['order_status','order_scheduled','change_request_applied','change_request_declined','delivery_status','prescription_quote','session_cancelled','session_link','prescription_quote_revised','doctor_note','course_changed','lab_status','lab_result_ready','delivery_new','delivery_assigned','provider_new_order','procedure_requested','procedure_decided','visit_summary_ready']));
end $$;
