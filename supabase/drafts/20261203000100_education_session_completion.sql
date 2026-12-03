-- wasla-test ONLY. Draft: a teacher can close a session as completed once it has actually ended.
-- Today the lifecycle is open -> cancelled, so nothing marks a session as having happened.
alter table public.tutor_sessions drop constraint if exists tutor_sessions_status_check;
alter table public.tutor_sessions add constraint tutor_sessions_status_check
  check (status in ('open','cancelled','completed'));
alter table public.tutor_sessions add column if not exists completed_at timestamptz;

-- An enrolled student keeps seeing the session after it completes, so the student card can show the outcome.
-- The check goes through a security-definer helper: session_enrollments has its own policy that reads
-- tutor_sessions, and a direct subquery here makes the two policies recurse (42P17).
create or replace function public.is_enrolled_in_session(p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.session_enrollments e
                  where e.session_id = p_session and e.student_id = (select auth.uid()) and e.status = 'booked')
$$;
revoke all on function public.is_enrolled_in_session(uuid) from public, anon;
grant execute on function public.is_enrolled_in_session(uuid) to authenticated;

drop policy if exists sessions_read_enrolled on public.tutor_sessions;
create policy sessions_read_enrolled on public.tutor_sessions for select to authenticated using (public.is_enrolled_in_session(id));

create or replace function public.teacher_complete_session(p_session uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_s public.tutor_sessions%rowtype;
  v_now timestamptz := now();
begin
  if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode = '42501'; end if;
  select s.* into v_s from public.tutor_sessions s
    join public.providers p on p.id = s.teacher_id
   where s.id = p_session and p.user_id = v_uid and p.kind = 'teacher' and p.approved and p.active;
  if not found then raise exception 'الحصة مش بتاعتك' using errcode = '42501'; end if;
  if v_s.status = 'completed' then raise exception 'الحصة مكتملة بالفعل' using errcode = '22023'; end if;
  if v_s.status <> 'open' then raise exception 'الحصة دي مش مفتوحة' using errcode = '22023'; end if;
  if v_now < v_s.starts_at + make_interval(mins => v_s.duration_min) then
    raise exception 'الحصة لسه ما انتهتش' using errcode = '22023';
  end if;
  update public.tutor_sessions set status = 'completed', completed_at = v_now where id = p_session;
  return v_now;
end $$;
revoke all on function public.teacher_complete_session(uuid) from public, anon;
grant execute on function public.teacher_complete_session(uuid) to authenticated;
