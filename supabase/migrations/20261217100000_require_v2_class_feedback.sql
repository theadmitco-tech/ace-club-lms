-- Reinstates class feedback as a requirement. A feedback obligation is created when a
-- student watches 80% of a recording, or when an admin marks a live class complete for
-- a student with an active live registration. While an obligation is open, other
-- sessions in the same subject stay locked until the feedback form is submitted.
begin;

create or replace function public.v2_learning_session_open(p_student uuid,p_batch uuid,p_session uuid,p_section text)
returns boolean language sql stable security definer set search_path='' as $$
 select left(p_session::text,8) in ('ace00001','ace00002')
 or not exists(select 1 from public.v2_feedback_obligations where student_id=p_student and section=p_section and feedback_id is null)
 or exists(select 1 from public.v2_feedback_obligations o where o.student_id=p_student and o.session_key=p_session and o.section=p_section and o.feedback_id is null
 and public.v2_curriculum_identity(o.batch_id,o.session_key)=public.v2_curriculum_identity(p_batch,p_session));
$$;
revoke all on function public.v2_learning_session_open(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

commit;
