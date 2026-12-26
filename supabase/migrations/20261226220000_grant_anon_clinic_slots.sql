-- A signed-out visitor can see a clinic's free slots.
--
-- clinic_available_slots returns only slot timestamps for one doctor and one day (it subtracts slots
-- that already have a non-cancelled order). It was granted to authenticated only, so the public booking
-- form loaded with an empty slot list and said «لا توجد مواعيد في هذا اليوم» to every visitor who had
-- not signed in first. The booking itself still needs a session: book_clinic_slot stays authenticated-only.
--
-- No patient data and no other person's bookings are exposed: the function reads provider_schedules and
-- orders, and returns timestamps.
grant execute on function public.clinic_available_slots(uuid, date) to anon;
