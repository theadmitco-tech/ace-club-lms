-- Repeat saves of the Study Plan and the Help content name their row.
-- Requests through the API run with pg-safeupdate, which refuses an UPDATE without a WHERE
-- clause (error 21000). Both tables hold a single row keyed by id = true, so the first save
-- inserted and every later save failed. Each update now names that row. Behaviour is otherwise
-- unchanged: same checks, same revision rule, same result.
begin;

create or replace function public.save_v2_study_plan(p_plan jsonb, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_current integer; v_row public.v2_study_plan;
begin
  perform public.v2_require_active_admin();
  if not public.v2_study_plan_valid(p_plan) then raise exception 'The Study Plan is invalid' using errcode = '22023'; end if;
  select revision into v_current from public.v2_study_plan where id for update;
  if coalesce(v_current, 0) is distinct from p_expected_revision then
    raise exception 'The Study Plan was changed by another save; reload to see it' using errcode = 'PT409';
  end if;
  if v_current is null then
    insert into public.v2_study_plan(document, revision, actor_id) values (p_plan, 1, auth.uid()) returning * into v_row;
  else
    update public.v2_study_plan set document = p_plan, revision = revision + 1, actor_id = auth.uid(), updated_at = statement_timestamp()
    where id returning * into v_row;
  end if;
  return jsonb_build_object('revision', v_row.revision, 'plan', v_row.document, 'updatedAt', v_row.updated_at);
end; $$;

create or replace function public.save_v2_help_content(p_content jsonb, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_current integer; v_row public.v2_help_content;
begin
  perform public.v2_require_active_admin();
  if not public.v2_help_content_valid(p_content) then raise exception 'The Help content is invalid' using errcode = '22023'; end if;
  select revision into v_current from public.v2_help_content where id for update;
  if coalesce(v_current, 0) is distinct from p_expected_revision then
    raise exception 'The Help content was changed by another save; reload to see it' using errcode = 'PT409';
  end if;
  if v_current is null then
    insert into public.v2_help_content(document, revision, actor_id) values (p_content, 1, auth.uid()) returning * into v_row;
  else
    update public.v2_help_content set document = p_content, revision = revision + 1, actor_id = auth.uid(), updated_at = statement_timestamp()
    where id returning * into v_row;
  end if;
  return jsonb_build_object('revision', v_row.revision, 'content', v_row.document, 'updatedAt', v_row.updated_at);
end; $$;

revoke all on function public.save_v2_study_plan(jsonb, integer), public.save_v2_help_content(jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.save_v2_study_plan(jsonb, integer), public.save_v2_help_content(jsonb, integer) to authenticated;

commit;
