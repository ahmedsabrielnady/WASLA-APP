-- The guard existed in the database but was never attached to a trigger, so a hand edit in the
-- dashboard could approve an account nobody can reach. Attached now, with the channel check widened
-- to the phone the platform actually holds: 11 of 13 approved providers carry their number on
-- providers.phone rather than provider_contacts, so the older check would have blocked two of the
-- four real providers from ever being re-approved.
create or replace function public.guard_provider_approval_needs_telegram()
returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if new.approved and not coalesce(old.approved, false)
     and not exists (select 1 from public.provider_telegram t
                      where t.user_id = new.user_id and t.chat_id is not null)
     and not exists (select 1 from public.provider_contacts c
                      where c.provider_id = new.id and c.phone ~ '^01[0-9]{9}$')
     and not (coalesce(new.phone, '') ~ '^01[0-9]{9}$') then
    raise exception 'اربط تيليجرام أو سجل رقم واتساب' using errcode = '42501';
  end if;
  return new;
end $function$;

revoke all on function public.guard_provider_approval_needs_telegram() from public, anon, authenticated;

create trigger providers_need_telegram_before_approval
  before insert or update on public.providers
  for each row execute function public.guard_provider_approval_needs_telegram();
