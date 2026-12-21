-- Live class session links and recording watch progress keep applying after a course is published again.
--
-- Both were stored against the exact course publication they were made in. Publishing again (for
-- example after adding a session) left the live classes without their course session, so a class
-- could not be completed and no feedback was asked for until an Admin linked every class again, and
-- students partway through a recording started again from zero.
--
-- Publishing now carries each live class's latest session link forward when the class and the
-- session are both still in the new publication, in the same subject, as meeting links already
-- are. Watch progress for a recording starts from the progress already recorded for the same
-- recording at the same link; a changed recording link still starts from zero.
begin;

create or replace function public.v2_carry_live_session_mappings(p_batch_id uuid,p_revision integer,p_document jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
 if p_document->>'state' is distinct from 'published' then return 0; end if;
 insert into public.v2_live_session_mappings(batch_id,event_key,publication_revision,session_key,actor_id,updated_at)
 select p_batch_id,m.event_key,p_revision,m.session_key,m.actor_id,m.updated_at
 from (select distinct on(event_key) event_key,session_key,actor_id,updated_at from public.v2_live_session_mappings
  where batch_id=p_batch_id and publication_revision<p_revision order by event_key,publication_revision desc) m
 where exists(select 1 from jsonb_array_elements(p_document->'events') e cross join jsonb_array_elements(p_document->'sessions') s
  where e->>'key'=m.event_key::text and e->>'kind'='live' and s->>'key'=m.session_key::text and e->>'section'=s->>'section')
 on conflict(batch_id,event_key,publication_revision) do nothing;
 get diagnostics v_count=row_count;
 return v_count;
end; $$;

create or replace function public.carry_v2_live_session_mappings()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform public.v2_carry_live_session_mappings(new.batch_id,new.revision,new.document);
 return new;
end; $$;
drop trigger if exists v2_carry_live_session_mappings on public.v2_batch_publication_revisions;
create trigger v2_carry_live_session_mappings after insert on public.v2_batch_publication_revisions
 for each row execute function public.carry_v2_live_session_mappings();

-- Restore links already lost by courses published again before this change.
select public.v2_carry_live_session_mappings(p.batch_id,p.revision,p.document)
from (select distinct on(batch_id) batch_id,revision,document from public.v2_batch_publication_revisions order by batch_id,revision desc) p;

create or replace function public.carry_v2_recording_watch_progress()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_previous public.v2_recording_watch_sessions%rowtype;
begin
 select * into v_previous from public.v2_recording_watch_sessions
 where student_id=new.student_id and batch_id=new.batch_id and session_key=new.session_key and recording_key=new.recording_key
  and url_hash=new.url_hash and publication_revision<new.publication_revision
 order by publication_revision desc limit 1;
 if found then
  new.covered:=new.covered+v_previous.covered;
  new.duration_seconds:=coalesce(new.duration_seconds,v_previous.duration_seconds);
 end if;
 return new;
end; $$;
drop trigger if exists v2_carry_recording_watch_progress on public.v2_recording_watch_sessions;
create trigger v2_carry_recording_watch_progress before insert on public.v2_recording_watch_sessions
 for each row execute function public.carry_v2_recording_watch_progress();

revoke all on function public.v2_carry_live_session_mappings(uuid,integer,jsonb),public.carry_v2_live_session_mappings(),
 public.carry_v2_recording_watch_progress() from public,anon,authenticated,service_role;

commit;
