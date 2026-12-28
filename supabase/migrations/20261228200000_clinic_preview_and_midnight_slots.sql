-- Private preview clinics (not listed publicly, openable only by direct link)
-- and late-night clinics whose schedule ends at midnight.

alter table public.providers
  add column if not exists preview_only boolean not null default false;

comment on column public.providers.preview_only is
  'Preview-only provider: reachable by direct link/RPC, never listed in public_doctors or any public list.';

create or replace view public.public_doctors as
 SELECT id,
    display_name,
    specialty,
    area,
    clinic_fee_egp
   FROM providers
  WHERE kind = 'doctor'::text AND approved AND active AND NOT is_test AND NOT preview_only;

-- The check constraint refused 00:00 as an end time, which is the only way to say "until midnight".
do $$
declare v_def text; v_inner text;
begin
  select pg_get_constraintdef(oid) into v_def
  from pg_constraint
  where conname = 'provider_schedules_check' and conrelid = 'public.provider_schedules'::regclass;
  if v_def is not null and v_def not like '%00:00:00%' then
    v_inner := substring(v_def from '^CHECK \((.*)\)$');
    execute 'alter table public.provider_schedules drop constraint provider_schedules_check';
    execute 'alter table public.provider_schedules add constraint provider_schedules_check check (('
            || coalesce(v_inner, 'true') || ') or (end_time = ''00:00:00''::time))';
  end if;
end $$;

-- A schedule ending at 00:00 means "until midnight", i.e. a window that crosses the day boundary.
create or replace function public.clinic_available_slots(p_provider uuid, p_day date)
 returns table(slot timestamp with time zone)
 language sql
 stable security definer
 set search_path to ''
as $function$
 select s.slot
 from (
   select
     (p_day + sc.start_time + (g * sc.slot_minutes || ' minutes')::interval)
       at time zone 'Africa/Cairo' as slot
   from public.provider_schedules sc
   cross join lateral generate_series(
     0,
     (extract(epoch from (
        case when sc.end_time <= sc.start_time
             then sc.end_time - sc.start_time + interval '1 day'
             else sc.end_time - sc.start_time end
     ))::int / 60 / sc.slot_minutes) - 1
   ) g
   where sc.provider_id = p_provider
     and sc.active
     and sc.weekday = extract(dow from p_day)::int
 ) s
 where s.slot > pg_catalog.now()
   and exists (
     select 1 from public.providers p
     where p.id = p_provider
       and p.kind = 'doctor'
       and p.approved = true
       and p.active = true
       and p.is_test = false
   )
   and not exists (
     select 1 from public.orders o
     where o.provider_id = p_provider
       and o.scheduled_at = s.slot
       and o.status <> 'cancelled'
   )
 order by s.slot;
$function$;

-- Single doctor by slug for the direct-link page (approved public OR preview_only).
create or replace function public.doctor_page(p_slug text)
 returns table (
   id uuid, display_name text, specialty text, area text, clinic_fee_egp integer,
   clinic_name text, preview_only boolean, slug text,
   hours jsonb
 )
 language sql
 stable security definer
 set search_path to ''
as $function$
 select p.id, p.display_name, p.specialty, p.area, p.clinic_fee_egp,
        c.name, p.preview_only, p.slug,
        coalesce((
          select jsonb_agg(jsonb_build_object(
                   'weekday', sc.weekday, 'start', sc.start_time,
                   'end', sc.end_time, 'slot_minutes', sc.slot_minutes)
                 order by sc.weekday)
          from public.provider_schedules sc
          where sc.provider_id = p.id and sc.active
        ), '[]'::jsonb)
 from public.providers p
 left join public.clinics c on c.id = p.clinic_id
 where p.slug = p_slug
   and p.kind = 'doctor'
   and p.active
   and not p.is_test
   and (p.approved or p.preview_only);
$function$;

grant execute on function public.doctor_page(text) to anon, authenticated;
