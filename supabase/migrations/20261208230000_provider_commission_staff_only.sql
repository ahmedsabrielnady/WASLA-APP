-- commission_bp on public.providers is commercial data: the share the platform takes from one merchant.
-- The table grant let any signed-in account read every provider's cut, along with delivery_fee_egp and user_id.
-- This moves the read behind a staff-only function; the matching grant change is applied right after the
-- client stops selecting the column (see 20261208230001_provider_columns_revoke.sql).
create or replace function public.provider_commissions()
returns table (provider_id uuid, commission_bp integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'not allowed' using errcode = '42501'; end if;
  return query select p.id, coalesce(p.commission_bp, 0) from public.providers p;
end $$;
revoke all on function public.provider_commissions() from public, anon;
grant execute on function public.provider_commissions() to authenticated;
