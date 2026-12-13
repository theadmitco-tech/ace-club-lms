-- Library sessions follow the course subject even when a caller omits productCode.
-- The Admin content workspace and the publication anchor check compose a course from its batch id,
-- publication revision and sessions only. Without productCode, the subject guard compared NULL and
-- never skipped a subject, so every subject course listed the sessions of all three shared libraries
-- (for example, a new Quant live batch offered Quant, Verbal and DI sessions). The subject now comes
-- from the batch when the caller does not pass it. Student views already passed productCode and keep
-- the same result.
begin;

create or replace function public.v2_compose_content(p_course jsonb,p_preview_id uuid default null,p_preview_revision integer default null,p_preview_visible boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; source jsonb; sessions jsonb:='[]'; v_section text; library uuid; v_product text;
begin
 if p_course is null then return null;end if;
 result:=public.v2_compose_cohort_content(p_course,p_preview_id,p_preview_revision,p_preview_visible);
 v_product:=coalesce(nullif(p_course->>'productCode',''),
  (select b.product_code from public.v2_course_batches b where b.id::text=p_course->>'batchId'));
 for v_section in select unnest(array['quant','verbal','di']) loop
  if v_product is distinct from 'full_course' and v_product is distinct from v_section then continue;end if;
  select batch_id into library from public.v2_library_sources l where l.section=v_section;
  if library is null then
   select sessions||coalesce(jsonb_agg(s),'[]') into sessions from jsonb_array_elements(result->'sessions') s where s->>'section'=v_section;
  else
   source:=public.v2_curriculum_source(library);
   if source is null then continue;end if;
   source:=public.v2_compose_local_content(source,p_preview_id,p_preview_revision,p_preview_visible);
   select sessions||coalesce(jsonb_agg(s),'[]') into sessions from jsonb_array_elements(source->'sessions') s where s->>'section'=v_section;
  end if;
 end loop;
 select sessions||coalesce(jsonb_agg(s),'[]') into sessions from jsonb_array_elements(result->'sessions') s where s->>'section'='programme';
 return jsonb_set(result,'{sessions}',sessions);
end;$$;

commit;
