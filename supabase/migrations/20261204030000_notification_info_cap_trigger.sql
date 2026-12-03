-- notifications.info is capped at 40 characters, and every function that writes a notification
-- built its own line, so each new line was a new way to roll back the transaction it ran inside
-- (an order, a provider join request). One trigger now holds the cap for every insert.
create or replace function public.notifications_cap_info() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v text; v_cut text;
begin
  if new.info is null then return new; end if;
  if char_length(new.info) <= 40 then return new; end if;
  v := left(new.info, 40);
  v_cut := nullif(btrim(regexp_replace(v, '[ ]+[^ ]*$', '')), '');
  if v_cut is not null and char_length(v_cut) >= 10 then
    new.info := v_cut;
  else
    new.info := v;
  end if;
  return new;
end $$;
drop trigger if exists notifications_cap_info on public.notifications;
create trigger notifications_cap_info before insert on public.notifications for each row execute function public.notifications_cap_info();
