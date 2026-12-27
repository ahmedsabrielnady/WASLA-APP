-- The doctor's patient file says whose file it is: the name comes from the profile, and only for a
-- patient this doctor actually has a case with.
create or replace function public.patient_file_name(p_patient uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(pr.full_name), ''), '')
    from public.profiles pr
   where pr.id = p_patient
     and exists (
       select 1 from public.orders o
         join public.providers p on p.id = o.provider_id
        where o.customer_id = p_patient
          and p.user_id = (select auth.uid())
     ) $$;

revoke all on function public.patient_file_name(uuid) from public;
grant execute on function public.patient_file_name(uuid) to authenticated;
