-- Admin-set question counts for V2 worksheets. The V2 practice log reads a worksheet's questions
-- from the master worksheet that shares its file address. A worksheet with a master copy has that
-- copy's count updated; a worksheet that exists only in V2 gets a master copy under one fixed,
-- hidden master session. The existing trigger turns each count into numbered question rows, so
-- practice logs, functions and earlier tables are unchanged. A count never drops below the highest
-- question any student has logged, because removing a question row deletes its logged answers.
begin;

insert into public.master_sessions(id, title, session_number, curriculum_version, is_archived)
select 'a0e00000-0000-4000-8000-000000000001', 'V2 worksheet question lists', 0, 'v2-worksheet-questions', true
where not exists (select 1 from public.master_sessions where id = 'a0e00000-0000-4000-8000-000000000001');

-- The same lookup order as v2_my_worksheet_source, so Admin edits the list students see.
create or replace function public.v2_worksheet_master_for(p_url text)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select m.master_material_id from public.materials m where m.file_url = p_url and m.type = 'worksheet' and m.master_material_id is not null limit 1),
    (select mm.id from public.master_materials mm where mm.file_url = p_url and mm.type = 'worksheet' limit 1));
$$;

create or replace function public.get_v2_worksheet_question_counts(p_urls text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.v2_require_active_admin();
  if cardinality(p_urls) > 500 then raise exception 'Too many worksheets requested' using errcode = '22023'; end if;
  return coalesce((select jsonb_object_agg(u, (select mm.question_count from public.master_materials mm where mm.id = public.v2_worksheet_master_for(u)))
    from unnest(p_urls) u where u is not null), '{}'::jsonb);
end; $$;

create or replace function public.set_v2_worksheet_question_count(p_url text, p_title text, p_count integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_master uuid; v_logged integer;
begin
  perform public.v2_require_active_admin();
  if p_url is null or btrim(p_url) = '' or char_length(p_url) > 2048 then raise exception 'A worksheet file is required' using errcode = '22023'; end if;
  if p_count is null or p_count < 1 or p_count > 300 then raise exception 'Enter between 1 and 300 questions' using errcode = '22023'; end if;
  -- One count change per worksheet at a time.
  perform pg_advisory_xact_lock(hashtextextended('v2-worksheet-count:' || p_url, 0));
  v_master := public.v2_worksheet_master_for(p_url);
  if v_master is null then
    insert into public.master_materials(master_session_id, type, title, file_url, question_count)
    values ('a0e00000-0000-4000-8000-000000000001', 'worksheet', coalesce(nullif(left(btrim(p_title), 200), ''), 'Worksheet'), p_url, p_count)
    returning id into v_master;
  else
    select greatest(
      coalesce((select max(q.question_number) from public.v2_worksheet_logs l join public.master_worksheet_questions q on q.id = l.question_id where q.master_material_id = v_master), 0),
      coalesce((select max(q.question_number) from public.student_question_logs l join public.master_worksheet_questions q on q.id = l.master_question_id where q.master_material_id = v_master), 0))
    into v_logged;
    if p_count < v_logged then
      raise exception 'Students have logged question %, so this worksheet needs at least % questions', v_logged, v_logged using errcode = '22023';
    end if;
    update public.master_materials set question_count = p_count where id = v_master;
  end if;
  return jsonb_build_object('url', p_url, 'count', p_count);
end; $$;

revoke all on function public.v2_worksheet_master_for(text), public.get_v2_worksheet_question_counts(text[]),
  public.set_v2_worksheet_question_count(text, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_v2_worksheet_question_counts(text[]), public.set_v2_worksheet_question_count(text, text, integer) to authenticated;

commit;
