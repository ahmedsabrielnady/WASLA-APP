-- Applied directly to PROD on 2 Jan 2027 by the implementation agent.
-- Rate limits on the four anonymous writers that must stay open: the three counters and the
-- guest teacher-request form. Each original body was renamed to <name>_core (not callable by
-- anon) and a thin wrapper applies rate_allow, then delegates. Limits as agreed: 30/min per
-- device and 200/min per IP for the counters, 3/hour per IP for request_teacher.
-- CAVEAT: a call that raises an exception rolls back its own rate_allow row, so a rejected
-- submission does not count. Harmless here because a rejected submission writes nothing.
alter function public.record_view(text, text, text) rename to record_view_core;
alter function public.ad_track(uuid, text, text) rename to ad_track_core;
alter function public.track_provider_event(uuid, text, text) rename to track_provider_event_core;
alter function public.request_teacher(text, text, text, text) rename to request_teacher_core;

revoke execute on function public.record_view_core(text, text, text) from public, anon, authenticated;
revoke execute on function public.ad_track_core(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.track_provider_event_core(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.request_teacher_core(text, text, text, text) from public, anon, authenticated;

create or replace function public.record_view(p_kind text, p_target text, p_visitor_key text)
returns void language plpgsql security definer set search_path to '' as $fn$
declare v_ip text;
begin
  begin
    v_ip := nullif(btrim(coalesce(current_setting('request.headers', true)::json ->> 'x-real-ip', '')), '');
    if v_ip is null then
      v_ip := nullif(btrim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', -1)), '');
    end if;
  exception when others then v_ip := null; end;
  if not public.rate_allow('view:dev:' || coalesce(left(p_visitor_key, 64), 'none'), 30, interval '1 minute') then return; end if;
  if v_ip is not null and not public.rate_allow('view:ip:' || v_ip, 200, interval '1 minute') then return; end if;
  perform public.record_view_core(p_kind, p_target, p_visitor_key);
end $fn$;

create or replace function public.ad_track(p_campaign uuid, p_kind text, p_visitor text)
returns void language plpgsql security definer set search_path to '' as $fn$
declare v_ip text;
begin
  begin
    v_ip := nullif(btrim(coalesce(current_setting('request.headers', true)::json ->> 'x-real-ip', '')), '');
    if v_ip is null then
      v_ip := nullif(btrim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', -1)), '');
    end if;
  exception when others then v_ip := null; end;
  if not public.rate_allow('ad:dev:' || coalesce(left(p_visitor, 64), 'none'), 30, interval '1 minute') then return; end if;
  if v_ip is not null and not public.rate_allow('ad:ip:' || v_ip, 200, interval '1 minute') then return; end if;
  perform public.ad_track_core(p_campaign, p_kind, p_visitor);
end $fn$;

create or replace function public.track_provider_event(p_provider uuid, p_event text, p_session text)
returns void language plpgsql security definer set search_path to '' as $fn$
declare v_ip text;
begin
  begin
    v_ip := nullif(btrim(coalesce(current_setting('request.headers', true)::json ->> 'x-real-ip', '')), '');
    if v_ip is null then
      v_ip := nullif(btrim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', -1)), '');
    end if;
  exception when others then v_ip := null; end;
  if not public.rate_allow('tpe:dev:' || coalesce(left(p_session, 80), 'none'), 30, interval '1 minute') then return; end if;
  if v_ip is not null and not public.rate_allow('tpe:ip:' || v_ip, 200, interval '1 minute') then return; end if;
  perform public.track_provider_event_core(p_provider, p_event, p_session);
end $fn$;

create or replace function public.request_teacher(p_slug text, p_name text, p_phone text, p_wants text)
returns jsonb language plpgsql security definer set search_path to '' as $fn$
declare v_ip text;
begin
  begin
    v_ip := nullif(btrim(coalesce(current_setting('request.headers', true)::json ->> 'x-real-ip', '')), '');
    if v_ip is null then
      v_ip := nullif(btrim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', -1)), '');
    end if;
  exception when others then v_ip := null; end;
  if not public.rate_allow('teacher:' || coalesce(v_ip, 'noip'), 3, interval '1 hour') then
    raise exception 'وصلتنا طلبات كتير من هنا. جرّب بعد شوية' using errcode = '54000';
  end if;
  return public.request_teacher_core(p_slug, p_name, p_phone, p_wants);
end $fn$;

revoke all on function public.record_view(text, text, text) from public;
revoke all on function public.ad_track(uuid, text, text) from public;
revoke all on function public.track_provider_event(uuid, text, text) from public;
revoke all on function public.request_teacher(text, text, text, text) from public;
grant execute on function public.record_view(text, text, text) to anon, authenticated, service_role;
grant execute on function public.ad_track(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.track_provider_event(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.request_teacher(text, text, text, text) to anon, authenticated, service_role;
