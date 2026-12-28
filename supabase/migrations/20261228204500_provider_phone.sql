-- The number a patient calls to book: the clinic's own line, not the doctor's account.
alter table public.providers add column if not exists phone text;

drop function if exists public.doctor_page(text);

create or replace function public.doctor_page(p_slug text)
 returns table (
   id uuid, display_name text, specialty text, area text, clinic_fee_egp integer,
   clinic_name text, preview_only boolean, slug text, address text, photo_url text, phone text,
   hours jsonb
 )
 language sql
 stable security definer
 set search_path to ''
as $function$
 select p.id, p.display_name, p.specialty, p.area, p.clinic_fee_egp,
        c.name, p.preview_only, p.slug, p.address, p.photo_url, p.phone,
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

update public.providers set phone = '01015390040' where slug = 'raed-qamar';
