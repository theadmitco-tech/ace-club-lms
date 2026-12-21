-- Live classes link to their course session on their own, and saved Meet links reach students at once.
--
-- Live class links: a live class created for a course session now takes an identifier derived from
-- that session's identifier (the first 128 bits of SHA-256 over 'v2-live-class:' and the session key,
-- written as a UUID). Every publication links each live class whose identifier is derived from a
-- published session in the same subject. The link depends only on identifiers, so renaming a class
-- or a session never changes it. A link an Admin chose, or one carried from an earlier publication,
-- is kept. Classes made before this change keep their random identifiers and are linked once by an
-- Admin; the link then carries forward.
--
-- Meet links: a link was only delivered when the batch was published after it was saved, and the
-- publish action is not offered while the schedule is unchanged, so links added after publishing
-- never reached students. Students now get the latest saved link for a published live class. The Meet
-- links page also keeps working after classes are added, moved or removed: saved links stay with
-- their classes and new classes start empty.
begin;

create or replace function public.v2_live_class_key(p_session_key text)
returns uuid language sql immutable set search_path='' as $$
 select substr(encode(pg_catalog.sha256(convert_to('v2-live-class:'||lower(p_session_key),'UTF8')),'hex'),1,32)::uuid
$$;

create or replace function public.v2_link_live_classes(p_batch_id uuid,p_revision integer,p_document jsonb,p_actor uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
 if p_document->>'state' is distinct from 'published' then return 0; end if;
 insert into public.v2_live_session_mappings(batch_id,event_key,publication_revision,session_key,actor_id)
 select p_batch_id,(e->>'key')::uuid,p_revision,(s->>'key')::uuid,p_actor
 from jsonb_array_elements(p_document->'events') e
 join jsonb_array_elements(p_document->'sessions') s
  on public.v2_live_class_key(s->>'key')=(e->>'key')::uuid and e->>'section'=s->>'section'
 where e->>'kind'='live'
 on conflict(batch_id,event_key,publication_revision) do nothing;
 get diagnostics v_count=row_count;
 return v_count;
end; $$;

-- Runs after v2_carry_live_session_mappings (triggers fire in name order), so carried links win.
create or replace function public.link_v2_live_classes()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform public.v2_link_live_classes(new.batch_id,new.revision,new.document,new.actor_id);
 return new;
end; $$;
drop trigger if exists v2_link_live_classes on public.v2_batch_publication_revisions;
create trigger v2_link_live_classes after insert on public.v2_batch_publication_revisions
 for each row execute function public.link_v2_live_classes();

select public.v2_link_live_classes(p.batch_id,p.revision,p.document,p.actor_id)
from (select distinct on(batch_id) batch_id,revision,document,actor_id from public.v2_batch_publication_revisions order by batch_id,revision desc) p;

create or replace function public.get_my_v2_meeting(p_batch_id uuid,p_event_key uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_product text; v_publication public.v2_batch_publication_revisions%rowtype; v_event jsonb; v_url text; v_session uuid;
begin
 select b.product_code into v_product from public.v2_course_batches b
 join public.v2_batch_enrollments e on e.batch_id=b.id and e.student_id=auth.uid() and e.active
 join public.v2_live_registrations r on r.batch_id=b.id and r.student_id=auth.uid() and r.active where b.id=p_batch_id;
 if not found or not public.can_access_v2_product(public.v2_entitlement_product_code(v_product)) then return null; end if;
 select * into v_publication from public.v2_batch_publication_revisions where batch_id=p_batch_id order by revision desc limit 1;
 if not found or v_publication.document->>'state'<>'published' then return null; end if;
 select e into v_event from jsonb_array_elements(v_publication.document->'events') e where e->>'key'=p_event_key::text and e->>'kind'='live';
 if not found or not public.can_access_v2_product(public.v2_entitlement_product_code(v_product),v_event->>'section') then return null; end if;
 select session_key into v_session from public.v2_live_session_mappings where batch_id=p_batch_id and event_key=p_event_key and publication_revision=v_publication.revision;
 if not public.v2_learning_session_open(auth.uid(),p_batch_id,v_session,v_event->>'section') then return null; end if;
 if exists(select 1 from public.v2_live_class_completions where batch_id=p_batch_id and event_key=p_event_key) then return null; end if;
 select nullif(btrim(l->>'url'),'') into v_url
 from (select request from public.v2_batch_meeting_revisions where batch_id=p_batch_id order by revision desc limit 1) m,
  lateral jsonb_array_elements(m.request->'links') l where l->>'key'=p_event_key::text;
 if v_url is null then return null; end if;
 return jsonb_build_object('batchId',p_batch_id,'eventKey',p_event_key,'url',v_url,'publicationRevision',v_publication.revision);
end; $$;

create or replace function public.read_v2_meeting_draft(p_batch_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_batch jsonb; v_links jsonb; v_saved public.v2_batch_meeting_revisions%rowtype;
begin
  if not public.is_portal_admin() then raise exception 'Active Admin access required' using errcode='42501'; end if;
  select r.document into v_batch from public.v2_course_batches b
    join public.v2_course_batch_revisions r on r.batch_id=b.id and r.revision=b.latest_revision
    where b.id=p_batch_id and b.state='draft';
  if not found then raise exception 'Draft batch unavailable' using errcode='22023'; end if;
  select * into v_saved from public.v2_batch_meeting_revisions where batch_id=p_batch_id order by revision desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_object('key',e->>'key','url',(
      select to_jsonb(nullif(btrim(l->>'url'),'')) from jsonb_array_elements(coalesce(v_saved.request->'links','[]'::jsonb)) l
      where l->>'key'=e->>'key' limit 1)) order by ordinal),'[]'::jsonb)
    into v_links from jsonb_array_elements(v_batch->'events') with ordinality as items(e,ordinal)
    where coalesce(e->>'kind','live') <> 'outline';
  return jsonb_build_object('batch',v_batch,'revision',coalesce(v_saved.revision,0),'links',v_links);
end;
$$;

revoke all on function public.v2_live_class_key(text),public.v2_link_live_classes(uuid,integer,jsonb,uuid),public.link_v2_live_classes()
 from public,anon,authenticated,service_role;
revoke all on function public.get_my_v2_meeting(uuid,uuid),public.read_v2_meeting_draft(uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_my_v2_meeting(uuid,uuid),public.read_v2_meeting_draft(uuid) to authenticated;

commit;
