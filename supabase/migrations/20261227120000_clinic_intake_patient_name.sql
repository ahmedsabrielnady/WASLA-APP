-- The doctor sees who the complaint belongs to: the intake payload now carries the patient's name.
drop function if exists public.get_visit_intake(uuid);

create or replace function public.get_visit_intake(p_order uuid)
returns table(complaint text, image_paths text[], consent_at timestamptz, patient_name text)
language sql stable security definer set search_path = '' as $$
 select i.complaint, i.image_paths, i.consent_at,
        coalesce(nullif(btrim(pr.full_name), ''), '')
   from public.visit_intake i
   join public.orders o on o.id = i.order_id
   left join public.profiles pr on pr.id = o.customer_id
  where i.order_id = p_order and o.status <> 'cancelled'
    and (o.customer_id = (select auth.uid())
      or exists(select 1 from public.providers p where p.id = o.provider_id and p.user_id = (select auth.uid()))) $$;

revoke all on function public.get_visit_intake(uuid) from public;
grant execute on function public.get_visit_intake(uuid) to authenticated;
