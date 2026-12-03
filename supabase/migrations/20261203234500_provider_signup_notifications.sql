-- An admin must hear when a provider signs up with an invite code, and when one is waiting for
-- approval. The app only reads public.notifications; nothing wrote to it outside the order flow,
-- so a merchant could sign up and sit pending with no signal at all.

create or replace function public.notify_admins_provider_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications (user_id, kind, ref_id, info)
    select pr.id,
           'provider_signup',
           new.id,
           concat_ws(' · ', nullif(new.display_name, ''), nullif(new.kind, ''), nullif(new.area, ''))
    from public.profiles pr
    where pr.role = 'admin';
    return new;
  elsif tg_op = 'UPDATE' and new.approved is distinct from old.approved then
    insert into public.notifications (user_id, kind, ref_id, info)
    select pr.id,
           case when new.approved then 'provider_approved' else 'provider_rejected' end,
           new.id,
           concat_ws(' · ', nullif(new.display_name, ''), nullif(new.kind, ''))
    from public.profiles pr
    where pr.role = 'admin';
    return new;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_provider_admin_notify on public.providers;
create trigger trg_provider_admin_notify
after insert or update of approved on public.providers
for each row execute function public.notify_admins_provider_event();
