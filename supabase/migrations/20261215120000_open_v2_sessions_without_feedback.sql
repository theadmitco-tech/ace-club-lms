-- Class feedback moved to an optional external form, so feedback no longer gates sessions. Every
-- caller of this check (published course content, learning state, resume point and live-class links)
-- now treats each session as open. Feedback records already collected are kept.
begin;

create or replace function public.v2_learning_session_open(p_student uuid, p_batch uuid, p_session uuid, p_section text)
returns boolean language sql stable security definer set search_path = '' as $$
  select true;
$$;
revoke all on function public.v2_learning_session_open(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;

commit;
