-- Course content edits (session names, added or replaced readings and recordings) keep applying after
-- a course is published again.
--
-- Each edit names the course publication it was made for. The course page applied an edit only while
-- that exact publication was current, so publishing the course again (for example after adding a
-- session) silently dropped every earlier edit: renamed sessions showed their original names and
-- replaced links showed the original links. An edit now applies to its session in that publication
-- and every later one. Saving or reviewing an edit still requires the current publication, and an
-- edit whose session no longer exists still has nothing to apply to.
begin;

create or replace function public.v2_compose_local_content(p_course jsonb,p_preview_id uuid default null,p_preview_revision integer default null,p_preview_visible boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sessions jsonb:='[]';s jsonb;content jsonb;items jsonb;entry record;t jsonb;kind text;key uuid;title text;row jsonb;sort_items jsonb;idx integer;
begin
 if p_course is null then return null;end if;
 for s in select value from jsonb_array_elements(p_course->'sessions') loop
  content:=s->'content';title:=s->>'title';
  for kind in select unnest(array['materials','recordings','preSessionReads','postSessionReads','heading']) loop
   select coalesce(jsonb_agg(jsonb_build_object('item',v,'order',n*100)),'[]') into sort_items from jsonb_array_elements(coalesce(content->kind,'[]')) with ordinality a(v,n);
   for entry in select h.id,case when h.id=p_preview_id then p_preview_visible else h.visible end visible,r.revision,r.document
    from public.v2_content_items h join public.v2_content_item_revisions r on r.item_id=h.id
     and r.revision=case when h.id=p_preview_id then p_preview_revision else h.published_revision end
    where r.document->>'kind'=kind order by h.id loop
    select value into t from jsonb_array_elements(entry.document->'targets') where value->>'batchId'=p_course->>'batchId' and value->>'sessionKey'=s->>'key';
    if t is null or (t->>'publicationRevision')::integer>(p_course->>'publicationRevision')::integer then continue;end if;
    if kind='heading' then if entry.visible then title:=entry.document->>'title';end if;continue;end if;
    if t->>'anchorKey' is not null and not exists(select 1 from jsonb_array_elements(content->'recordings') r where r->>'key'=public.v2_content_anchor((p_course->>'batchId')::uuid,(s->>'key')::uuid,(t->>'anchorKey')::uuid,p_preview_id,p_preview_revision,p_preview_visible)::text) then continue;end if;
    if t->>'replaceKey' is not null then
     select coalesce(jsonb_agg(v),'[]') into sort_items from jsonb_array_elements(sort_items) v where v#>>'{item,key}'<>t->>'replaceKey';
    end if;
    if entry.visible then
     key:=public.v2_content_key(entry.id,entry.revision);
     sort_items:=sort_items||jsonb_build_array(jsonb_build_object('order',(t->>'order')::integer,'item',jsonb_build_object('key',key,'title',entry.document->>'title','url',entry.document->>'url')));
    end if;
   end loop;
   if kind<>'heading' then
    select coalesce(jsonb_agg(v->'item' order by (v->>'order')::integer,v#>>'{item,key}'),'[]') into items from jsonb_array_elements(sort_items) v;
    content:=jsonb_set(content,array[kind],items);
   end if;
  end loop;
  sessions:=sessions||jsonb_build_array(jsonb_set(jsonb_set(s,'{content}',content),'{title}',to_jsonb(title)));
 end loop;
 return jsonb_set(p_course,'{sessions}',sessions);
end;$$;

create or replace function public.v2_local_content_placements(p_course jsonb,p_preview_id uuid default null,p_preview_revision integer default null,p_preview_visible boolean default true)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('key',public.v2_content_key(i.id,r.revision),'sessionKey',t->>'sessionKey','placement',t->>'placement','anchorKey',public.v2_content_anchor((p_course->>'batchId')::uuid,(t->>'sessionKey')::uuid,(t->>'anchorKey')::uuid,p_preview_id,p_preview_revision,p_preview_visible),'order',(t->>'order')::integer) order by (t->>'order')::integer,i.id),'[]')
 from public.v2_content_items i join public.v2_content_item_revisions r on r.item_id=i.id and r.revision=case when i.id=p_preview_id then p_preview_revision else i.published_revision end
 cross join lateral jsonb_array_elements(r.document->'targets') t
 where case when i.id=p_preview_id then p_preview_visible else i.visible end
 and t->>'batchId'=p_course->>'batchId' and (t->>'publicationRevision')::integer<=(p_course->>'publicationRevision')::integer
 and exists(select 1 from jsonb_array_elements(p_course->'sessions') s cross join lateral jsonb_each(s->'content') k cross join lateral jsonb_array_elements(k.value) item
 where s->>'key'=t->>'sessionKey' and item->>'key'=public.v2_content_key(i.id,r.revision)::text);
$$;

revoke all on function public.v2_compose_local_content(jsonb,uuid,integer,boolean),public.v2_local_content_placements(jsonb,uuid,integer,boolean) from public,anon,authenticated,service_role;

commit;
