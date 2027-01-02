-- The public doctor list is what the clinic section books from. It already hid test providers,
-- unapproved ones and preview-only ones; it did not require the doctor to have a working weekly
-- schedule, so a doctor with no bookable hours still appeared with a booking button and an empty
-- time list. The booking path now shows only a doctor who can actually be booked.
--
-- This was applied to the project while fixing the clinic section; this file is the record.

create or replace view public.public_doctors as
select
  p.id,
  p.display_name,
  p.specialty,
  p.area,
  p.clinic_fee_egp
from public.providers p
where p.kind = 'doctor'
  and p.approved
  and p.active
  and not p.is_test
  and not p.preview_only
  and exists (
    select 1
    from public.provider_schedules s
    where s.provider_id = p.id and s.active
  );

grant select on public.public_doctors to anon;
