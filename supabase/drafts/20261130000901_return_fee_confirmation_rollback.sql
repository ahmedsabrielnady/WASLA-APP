-- wasla-test ONLY. Rolls back 20261130000900: drop customer_confirm_fee_refund, then re-run customer_confirm_return_refund and staff_resolve_return from 20261130000500, staff_record_fee_refund and list_returns from 20261130000800. Columns stay (history rule).
drop function if exists public.customer_confirm_fee_refund(uuid,boolean,text);
