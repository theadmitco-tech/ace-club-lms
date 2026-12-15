-- Aligns Verbal sessions 4-6 with the published timetable and republishes the Verbal library once.
--   VA 4: RC Point of View + CR Evaluate the Conclusion  <- RC: POV Qs, CR: Evaluate, CR: Complete the Argument
--   VA 5: RC Inferences + CR Paradoxes                   <- RC: Inference Qs, CR: Paradoxes
--   VA 6: RC Function & Role + CR Boldface               <- RC: Function & Role Qs, CR: Boldface
-- Pre-reads keep their keys and move between sessions; worksheets and other content stay put.
-- The seven Verbal Notion pre-reads also move to the public embed address of the course site.
-- Runs as the named Admin through the same save and publish functions as the Admin editor, in one
-- transaction: any missing session or item stops it with nothing changed. Re-running changes nothing.
-- Before running, replace ADMIN_EMAIL_HERE with the email of an active Admin account.
begin;

select set_config('request.jwt.claim.sub', coalesce((select u.id::text from auth.users u join public.profiles p on p.id = u.id
  where lower(u.email) = lower('ADMIN_EMAIL_HERE') and p.role = 'admin' and p.is_active), ''), true);
select set_config('request.jwt.claims', json_build_object('sub', current_setting('request.jwt.claim.sub', true), 'role', 'authenticated')::text, true);

do $$
declare
  v_batch uuid; d jsonb; sessions jsonb; target jsonb; items jsonb := '{}'; s jsonb; i jsonb; k text;
  v_request jsonb; v_publication jsonb; v_published integer; v_saved jsonb; changed boolean;
  site constant text := 'https://nebula-darkness-356.notion.site/ebd//';
  plan constant jsonb := '[
    {"number": 4, "title": "VA 4: RC Point of View + CR Evaluate the Conclusion", "reads": ["RC: POV Qs", "CR: Evaluate", "CR: Complete the Argument"]},
    {"number": 5, "title": "VA 5: RC Inferences + CR Paradoxes", "reads": ["RC: Inference Qs", "CR: Paradoxes"]},
    {"number": 6, "title": "VA 6: RC Function & Role + CR Boldface", "reads": ["RC: Function & Role Qs", "CR: Boldface"]}]';
begin
  if current_setting('request.jwt.claim.sub', true) = '' then raise exception 'The Admin account was not found or is not an active Admin'; end if;
  select batch_id into v_batch from public.v2_library_sources where section = 'verbal';
  if v_batch is null then raise exception 'No Verbal library is configured'; end if;
  select x into d from jsonb_array_elements(public.list_v2_batch_drafts()) x where (x->>'id')::uuid = v_batch;
  if d is null or d->'sessions' is null then raise exception 'The Verbal library draft was not found'; end if;

  -- Collect the pre-reads of sessions 4-6 by title; every planned title must exist exactly once.
  for s in select x from jsonb_array_elements(d->'sessions') x where x->>'title' ~ '^VA [456]:' loop
    for i in select x from jsonb_array_elements(s->'content'->'preSessionReads') x loop
      if items ? (i->>'title') then raise exception 'Two Verbal pre-reads are titled "%"', i->>'title'; end if;
      items := items || jsonb_build_object(i->>'title', i);
    end loop;
  end loop;
  for k in select jsonb_array_elements_text(p->'reads') from jsonb_array_elements(plan) p loop
    if not items ? k then raise exception 'Verbal pre-read "%" was not found in VA 4-6', k; end if;
  end loop;
  if (select count(*) from jsonb_object_keys(items)) <> 7 then raise exception 'VA 4-6 hold pre-reads outside the plan; review them before re-running'; end if;

  -- Public embed address for every Verbal Notion page that still points elsewhere.
  for k in select jsonb_object_keys(items) loop
    if items->k->>'url' !~ '^https://nebula-darkness-356\.notion\.site/ebd//' then
      items := jsonb_set(items, array[k, 'url'], to_jsonb(site || substring(items->k->>'url' from '([0-9a-f]{32})(?:\?|$)')));
      if items->k->>'url' !~ '[0-9a-f]{32}$' then raise exception 'No Notion page id in the link of "%"', k; end if;
    end if;
  end loop;

  select jsonb_agg(case
      when x->>'title' ~ '^VA [456]:' then
        (select jsonb_set(jsonb_set(x, '{title}', p->'title'), '{content,preSessionReads}',
           (select jsonb_agg(items->r order by n) from jsonb_array_elements_text(p->'reads') with ordinality r(r, n)))
         from jsonb_array_elements(plan) p where (p->>'number') = substring(x->>'title' from '^VA ([456]):'))
      else x end order by n)
    into sessions from jsonb_array_elements(d->'sessions') with ordinality t(x, n);
  changed := sessions is distinct from d->'sessions';

  if changed then
    v_request := jsonb_build_object('id', d->'id', 'templateId', d->'templateId', 'templateRevision', d->'templateRevision',
      'expectedRevision', d->'revision', 'requestId', gen_random_uuid(), 'title', d->'title', 'startDate', d->'startDate',
      'timeZone', d->'timeZone', 'sessions', sessions,
      'events', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', e->'key', 'localDate', e->'localDate',
        'localStartTime', e->'localStartTime', 'durationMinutes', e->'durationMinutes', 'instructor', e->'instructor', 'capacity', e->'capacity',
        'kind', e->'kind', 'title', case when e->>'kind' = 'outline' then null else e->'title' end,
        'section', case when e->>'kind' = 'outline' then null else e->'section' end)))
        from jsonb_array_elements(d->'events') e), '[]'));
    v_saved := public.save_v2_batch_draft(v_request, public.preview_v2_batch_draft(v_request)->>'fingerprint');
  else
    v_saved := jsonb_build_object('draft', d);
  end if;

  -- Publish the saved revision unless it is already the published one.
  select max(revision) into v_published from public.v2_batch_publication_revisions where batch_id = v_batch;
  if (select batch_revision from public.v2_batch_publication_revisions where batch_id = v_batch and revision = v_published)
     is distinct from (v_saved->'draft'->>'revision')::integer then
    v_publication := jsonb_build_object('batchId', v_batch, 'batchRevision', (v_saved->'draft'->>'revision')::integer,
      'expectedRevision', coalesce(v_published, 0), 'requestId', gen_random_uuid(), 'action', 'publish');
    perform public.save_v2_batch_publication(v_publication, public.preview_v2_batch_publication(v_publication)->>'fingerprint');
  end if;
end $$;

select s->>'title' as session, string_agg(i->>'title', ' · ' order by n) as pre_reads,
       bool_and(i->>'url' like 'https://nebula-darkness-356.notion.site/ebd//%') as public_links
from public.v2_library_sources l
join lateral (select batch_revision from public.v2_batch_publication_revisions p where p.batch_id = l.batch_id order by revision desc limit 1) p on true
join public.v2_course_batch_revisions r on r.batch_id = l.batch_id and r.revision = p.batch_revision
cross join lateral jsonb_array_elements(r.document->'sessions') s
cross join lateral jsonb_array_elements(s->'content'->'preSessionReads') with ordinality i(i, n)
where l.section = 'verbal' and s->>'title' ~ '^VA [456]:'
group by s->>'title' order by 1;

commit;
