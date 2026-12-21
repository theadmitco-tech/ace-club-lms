-- Live classes complete on their own once their scheduled end has passed, so registered students are
-- asked for feedback without an Admin marking each class. Admins can still complete a class early.
--
-- * A class completes 15 minutes after its scheduled end, which allows for classes that overrun.
-- * Only classes mapped to a course session complete automatically; without a mapping there is no
--   session to ask feedback about, and completing would block the feedback once a mapping is added.
-- * Only classes that ended within the last three days complete automatically, so classes that ended
--   before this change never ask students for a backlog of feedback at once.
-- * Completion is checked when a registered student or an Admin opens the site; nothing runs on a timer.
begin;

alter table public.v2_live_class_completions
 alter column actor_id drop not null,
 add column automatic boolean not null default false,
 add constraint v2_live_completion_actor check (automatic or actor_id is not null);

-- Completes the batch's ended, mapped live classes in its latest publication. Inserting the completion
-- runs the existing trigger that asks each registered student for feedback.
create function public.v2_complete_ended_live_classes(p_batch uuid,p_now timestamptz)
returns integer language plpgsql security definer set search_path='' as $$
declare v_publication public.v2_batch_publication_revisions%rowtype; v_done integer:=0; v_rows integer;
 v_event jsonb; v_ends timestamptz;
begin
 select * into v_publication from public.v2_batch_publication_revisions where batch_id=p_batch order by revision desc limit 1;
 if not found or v_publication.document->>'state' is distinct from 'published' then return 0; end if;
 for v_event in select e from jsonb_array_elements(coalesce(v_publication.document->'events','[]'::jsonb)) e where e->>'kind'='live' loop
  begin v_ends:=(v_event->>'endsAt')::timestamptz; exception when others then v_ends:=null; end;
  if v_ends is null or p_now<v_ends+interval '15 minutes' or v_ends<p_now-interval '3 days' then continue; end if;
  if not exists(select 1 from public.v2_live_session_mappings m where m.batch_id=p_batch and m.event_key=(v_event->>'key')::uuid
   and m.publication_revision=v_publication.revision) then continue; end if;
  insert into public.v2_live_class_completions(batch_id,event_key,publication_revision,actor_id,automatic)
   values(p_batch,(v_event->>'key')::uuid,v_publication.revision,null,true)
   on conflict(batch_id,event_key) do nothing;
  get diagnostics v_rows=row_count; v_done:=v_done+v_rows;
 end loop;
 return v_done;
end; $$;

-- Called when a student opens the site: completes ended classes in the batches where they hold a live seat.
create function public.complete_my_ended_v2_live_classes() returns integer
language plpgsql security definer set search_path='' as $$
declare v_batch uuid; v_done integer:=0;
begin
 if auth.uid() is null then return 0; end if;
 for v_batch in select r.batch_id from public.v2_live_registrations r where r.student_id=auth.uid() and r.active order by r.batch_id loop
  v_done:=v_done+public.v2_complete_ended_live_classes(v_batch,statement_timestamp());
 end loop;
 return v_done;
end; $$;

-- Called when an Admin opens a batch's live classes, so the list shows classes that have ended as complete.
create function public.complete_ended_v2_live_classes(p_batch_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
begin
 if not public.is_portal_admin() then raise exception 'Active Admin access required' using errcode='42501'; end if;
 return public.v2_complete_ended_live_classes(p_batch_id,statement_timestamp());
end; $$;

revoke all on function public.v2_complete_ended_live_classes(uuid,timestamptz) from public,anon,authenticated,service_role;
revoke all on function public.complete_my_ended_v2_live_classes(),public.complete_ended_v2_live_classes(uuid) from public,anon,authenticated,service_role;
grant execute on function public.complete_my_ended_v2_live_classes(),public.complete_ended_v2_live_classes(uuid) to authenticated;

commit;
