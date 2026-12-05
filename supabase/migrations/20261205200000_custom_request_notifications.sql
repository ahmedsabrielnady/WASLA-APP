-- The customer hears every change to their «اطلب أي حاجة» request inside the site: one notification
-- kind per stage so the bell carries the sentence, and the ref (plus the price when quoted) as info.
-- info is capped at 40 characters by notifications_info_check, so the sentence lives in the kind.

do $do$
declare v_def text; v_kinds text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check';
  if v_def is not null then
    v_kinds := array(select distinct m[1] from regexp_matches(v_def, '''([a-z_]+)''', 'g') m);
  else
    v_kinds := array[]::text[];
  end if;
  v_kinds := v_kinds || array(select distinct kind from public.notifications);
  v_kinds := v_kinds || array['custom_new','custom_quoted','custom_accepted','custom_confirmed',
                               'custom_bought','custom_out_for_delivery','custom_delivered',
                               'custom_closed','custom_cancelled','custom_refused'];
  v_kinds := array(select distinct unnest(v_kinds) order by 1);
  if v_def is not null then
    execute 'alter table public.notifications drop constraint notifications_kind_check';
  end if;
  execute format('alter table public.notifications add constraint notifications_kind_check check (kind in (%s))',
                 (select string_agg(quote_literal(k), ',') from unnest(v_kinds) k));
end $do$;

create or replace function public.custom_request_notify_customer()
returns trigger language plpgsql security definer set search_path to ''
as $f$
declare v_kind text; v_info text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  v_kind := 'custom_' || new.status;
  v_info := case when new.status = 'quoted'
    then new.ref || ' · ' || coalesce(new.price_egp, 0)::text || ' ج.م + توصيل ' || coalesce(new.delivery_fee_egp, 0)::text
    else new.ref end;
  insert into public.notifications (user_id, kind, ref_id, info)
  values (new.customer_id, v_kind, new.id, left(v_info, 40));
  return new;
end $f$;
