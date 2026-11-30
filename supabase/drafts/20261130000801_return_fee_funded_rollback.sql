-- wasla-test ONLY. Rolls back 20261130000800. Restores merchant_inspect_return (000500) and list_returns (000700) by re-running those drafts' function bodies after this file.
drop function if exists public.staff_record_fee_refund(uuid,integer,text);
-- Columns stay until their data is reviewed (append-only history rule); drop only on explicit instruction:
-- alter table public.return_requests drop column wasla_fee_refund_due_egp, drop column wasla_fee_refund_recorded_egp, drop column wasla_fee_refund_recorded_at;
-- Then re-run merchant_inspect_return from 20261130000500 and list_returns from 20261130000700, and drop function public.return_paid_delivery_fee(uuid).
