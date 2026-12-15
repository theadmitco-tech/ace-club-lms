-- Students log full-length GMAT mocks and sectional tests taken on external platforms.
-- A log holds test-level details; its section rows hold questions, correct answers and optional
-- scores. Accuracy is derived from the counts and never entered. Missing scores and percentiles
-- stay NULL. Students write only through save_my_mock_log and delete_my_mock_log; they read only
-- their own rows, and active Admins read every row.
begin;

create type public.mock_test_type as enum ('full', 'sectional');
create type public.mock_section as enum ('quant', 'verbal', 'di');

create table public.mock_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  test_type public.mock_test_type not null,
  provider text not null check (length(btrim(provider)) between 1 and 80),
  test_name text check (test_name is null or length(btrim(test_name)) between 1 and 120),
  test_date date not null check (test_date >= date '2015-01-01'),
  -- GMAT Focus Edition total scores run from 205 to 805.
  overall_score integer check (overall_score is null or (test_type = 'full' and overall_score between 205 and 805)),
  overall_percentile numeric(5,2) check (overall_percentile is null or (test_type = 'full' and overall_percentile between 0 and 100)),
  notes text check (notes is null or length(notes) <= 2000),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp()
);
create index mock_logs_user_date_idx on public.mock_logs(user_id, test_date desc, created_at desc);

create table public.mock_log_sections (
  id uuid primary key default gen_random_uuid(),
  mock_log_id uuid not null references public.mock_logs(id) on delete cascade,
  section public.mock_section not null,
  total_questions integer not null check (total_questions between 1 and 200),
  correct_answers integer not null check (correct_answers between 0 and total_questions),
  unanswered_questions integer check (unanswered_questions is null or (unanswered_questions >= 0 and correct_answers + unanswered_questions <= total_questions)),
  accuracy numeric(5,2) generated always as (round(correct_answers * 100.0 / nullif(total_questions, 0), 2)) stored,
  -- GMAT Focus Edition section scores run from 60 to 90.
  section_score integer check (section_score is null or section_score between 60 and 90),
  percentile numeric(5,2) check (percentile is null or percentile between 0 and 100),
  unique (mock_log_id, section)
);

-- A full mock has exactly Quant, Verbal and DI; a sectional test has exactly one section.
create or replace function public.mock_log_sections_complete()
returns trigger language plpgsql set search_path = '' as $$
declare v_log uuid; v_type public.mock_test_type; v_count integer;
begin
  if tg_table_name = 'mock_logs' then v_log := new.id;
  elsif tg_op = 'DELETE' then v_log := old.mock_log_id;
  else v_log := new.mock_log_id; end if;
  select test_type into v_type from public.mock_logs where id = v_log;
  if v_type is null then return null; end if;
  select count(*) into v_count from public.mock_log_sections where mock_log_id = v_log;
  if (v_type = 'full' and v_count <> 3) or (v_type = 'sectional' and v_count <> 1) then
    raise exception 'A full mock needs Quant, Verbal and DI; a sectional test needs one section' using errcode = '23514';
  end if;
  return null;
end; $$;
create constraint trigger mock_logs_sections_complete after insert or update on public.mock_logs
  deferrable initially deferred for each row execute function public.mock_log_sections_complete();
create constraint trigger mock_log_sections_complete after insert or update or delete on public.mock_log_sections
  deferrable initially deferred for each row execute function public.mock_log_sections_complete();

alter table public.mock_logs enable row level security;
alter table public.mock_log_sections enable row level security;
revoke all on table public.mock_logs, public.mock_log_sections from public, anon, authenticated;
grant select on table public.mock_logs, public.mock_log_sections to authenticated;
create policy mock_logs_read on public.mock_logs for select to authenticated
  using (user_id = auth.uid() or public.is_portal_admin());
create policy mock_log_sections_read on public.mock_log_sections for select to authenticated
  using (exists (select 1 from public.mock_logs l where l.id = mock_log_id and (l.user_id = auth.uid() or public.is_portal_admin())));

create or replace function public.mock_require_active_student()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform 1 from public.profiles where id = auth.uid() and role = 'student' and is_active;
  if not found then raise exception 'Active student access required' using errcode = '42501'; end if;
end; $$;

-- Optional numbers arrive as JSON numbers or null; anything else is rejected.
create or replace function public.mock_json_int(p jsonb, p_key text, p_required boolean)
returns integer language plpgsql immutable set search_path = '' as $$
begin
  if p->p_key is null or jsonb_typeof(p->p_key) = 'null' then
    if p_required then raise exception '% is required', p_key using errcode = '22023'; end if;
    return null;
  end if;
  if jsonb_typeof(p->p_key) <> 'number' or (p->>p_key)::numeric <> trunc((p->>p_key)::numeric) then
    raise exception '% must be a whole number', p_key using errcode = '22023';
  end if;
  return (p->>p_key)::integer;
end; $$;

create or replace function public.mock_json_percent(p jsonb, p_key text)
returns numeric language plpgsql immutable set search_path = '' as $$
begin
  if p->p_key is null or jsonb_typeof(p->p_key) = 'null' then return null; end if;
  if jsonb_typeof(p->p_key) <> 'number' then raise exception '% must be a number', p_key using errcode = '22023'; end if;
  return round((p->>p_key)::numeric, 2);
end; $$;

create or replace function public.mock_json_text(p jsonb, p_key text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p->p_key is null or jsonb_typeof(p->p_key) = 'null' then return null; end if;
  if jsonb_typeof(p->p_key) <> 'string' then raise exception '% must be text', p_key using errcode = '22023'; end if;
  return nullif(btrim(p->>p_key), '');
end; $$;

/*
 * Creates (p_id null) or replaces one of the caller's logs and its sections in one transaction.
 * p_log: { testType, provider, testName, testDate, overallScore, overallPercentile, notes,
 *          sections: [{ section, totalQuestions, correctAnswers, unansweredQuestions, sectionScore, percentile }] }
 */
create or replace function public.save_my_mock_log(p_id uuid, p_log jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_type public.mock_test_type; v_section jsonb; v_sections text[];
begin
  perform public.mock_require_active_student();
  if p_log is null or jsonb_typeof(p_log) <> 'object' or jsonb_typeof(p_log->'sections') <> 'array' then
    raise exception 'The mock log is invalid' using errcode = '22023';
  end if;
  if p_log->>'testType' not in ('full', 'sectional') then raise exception 'Choose a test type' using errcode = '22023'; end if;
  v_type := (p_log->>'testType')::public.mock_test_type;
  if (p_log->>'testDate') !~ '^\d{4}-\d{2}-\d{2}$' or (p_log->>'testDate')::date > (statement_timestamp() at time zone 'Asia/Kolkata')::date + 1 then
    raise exception 'Choose the date the test was taken' using errcode = '22023';
  end if;
  select array_agg(s->>'section' order by s->>'section') into v_sections from jsonb_array_elements(p_log->'sections') s;
  if (v_type = 'full' and v_sections is distinct from array['di', 'quant', 'verbal'])
     or (v_type = 'sectional' and (cardinality(v_sections) <> 1 or v_sections[1] not in ('quant', 'verbal', 'di'))) then
    raise exception 'A full mock needs Quant, Verbal and DI; a sectional test needs one section' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.mock_logs(user_id, test_type, provider, test_name, test_date, overall_score, overall_percentile, notes)
    values (auth.uid(), v_type, coalesce(public.mock_json_text(p_log, 'provider'), ''), public.mock_json_text(p_log, 'testName'), (p_log->>'testDate')::date,
      public.mock_json_int(p_log, 'overallScore', false), public.mock_json_percent(p_log, 'overallPercentile'), public.mock_json_text(p_log, 'notes'))
    returning id into v_id;
  else
    update public.mock_logs set test_type = v_type, provider = coalesce(public.mock_json_text(p_log, 'provider'), ''), test_name = public.mock_json_text(p_log, 'testName'),
      test_date = (p_log->>'testDate')::date, overall_score = public.mock_json_int(p_log, 'overallScore', false),
      overall_percentile = public.mock_json_percent(p_log, 'overallPercentile'), notes = public.mock_json_text(p_log, 'notes'), updated_at = statement_timestamp()
    where id = p_id and user_id = auth.uid() returning id into v_id;
    if v_id is null then raise exception 'This mock log was not found' using errcode = 'P0002'; end if;
    delete from public.mock_log_sections where mock_log_id = v_id;
  end if;

  for v_section in select jsonb_array_elements(p_log->'sections') loop
    insert into public.mock_log_sections(mock_log_id, section, total_questions, correct_answers, unanswered_questions, section_score, percentile)
    values (v_id, (v_section->>'section')::public.mock_section, public.mock_json_int(v_section, 'totalQuestions', true), public.mock_json_int(v_section, 'correctAnswers', true),
      public.mock_json_int(v_section, 'unansweredQuestions', false), public.mock_json_int(v_section, 'sectionScore', false), public.mock_json_percent(v_section, 'percentile'));
  end loop;
  return v_id;
end; $$;

create or replace function public.delete_my_mock_log(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.mock_require_active_student();
  delete from public.mock_logs where id = p_id and user_id = auth.uid();
  if not found then raise exception 'This mock log was not found' using errcode = 'P0002'; end if;
end; $$;

-- Logs with their sections, oldest first: the caller's own, or (for Admins) everyone's via list_admin_mock_logs.
create or replace function public.mock_logs_json(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'userId', l.user_id, 'testType', l.test_type, 'provider', l.provider, 'testName', l.test_name,
    'testDate', l.test_date, 'overallScore', l.overall_score, 'overallPercentile', l.overall_percentile, 'notes', l.notes, 'createdAt', l.created_at,
    'sections', (select jsonb_agg(jsonb_build_object('section', s.section, 'totalQuestions', s.total_questions, 'correctAnswers', s.correct_answers,
      'unansweredQuestions', s.unanswered_questions, 'accuracy', s.accuracy, 'sectionScore', s.section_score, 'percentile', s.percentile)
      order by array_position(array['quant', 'verbal', 'di']::public.mock_section[], s.section)) from public.mock_log_sections s where s.mock_log_id = l.id))
    order by l.test_date, l.created_at), '[]'::jsonb)
  from public.mock_logs l where p_user is null or l.user_id = p_user;
$$;

create or replace function public.list_my_mock_logs()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.mock_require_active_student();
  return public.mock_logs_json(auth.uid());
end; $$;

-- Read-only Admin view: every student with their active batches, and every logged test.
create or replace function public.list_admin_mock_logs()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.v2_require_active_admin();
  return jsonb_build_object(
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'email', p.email,
      'batchIds', coalesce((select jsonb_agg(e.batch_id order by e.batch_id) from public.v2_batch_enrollments e where e.student_id = p.id and e.active), '[]'::jsonb))
      order by lower(coalesce(p.full_name, p.email)))
      from public.profiles p where p.role = 'student' and p.is_active), '[]'::jsonb),
    'logs', public.mock_logs_json(null));
end; $$;

revoke all on function public.mock_log_sections_complete(), public.mock_require_active_student(), public.mock_json_int(jsonb, text, boolean),
  public.mock_json_percent(jsonb, text), public.mock_json_text(jsonb, text), public.save_my_mock_log(uuid, jsonb), public.delete_my_mock_log(uuid),
  public.mock_logs_json(uuid), public.list_my_mock_logs(), public.list_admin_mock_logs() from public, anon, authenticated;
grant execute on function public.save_my_mock_log(uuid, jsonb), public.delete_my_mock_log(uuid), public.list_my_mock_logs(), public.list_admin_mock_logs() to authenticated;

commit;
