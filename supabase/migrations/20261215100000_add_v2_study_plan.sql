-- The Study Plan: one weekly timetable that Admin arranges and every signed-in student reads.
-- Until the first save, the application shows its built-in timetable. Saves are checked against
-- the revision the Admin opened, so two Admin tabs cannot overwrite each other unnoticed.
-- Document: { firstFriday: 'YYYY-MM-DD' (a Friday), weeks: [ week 0 (before the course), week 1, ... ] }
--   week: { layout: 'days', days: [item|null, item|null, item|null] } | { layout: 'whole', whole: item|null }
--   item: { kind: 'session', section: quant|verbal|di, number: 1-99, title } | { kind: 'mock'|'event', title }
begin;

create table public.v2_study_plan (
  id boolean primary key default true check (id),
  document jsonb not null,
  revision integer not null check (revision > 0),
  actor_id uuid not null references public.profiles(id),
  updated_at timestamptz not null default statement_timestamp()
);
alter table public.v2_study_plan enable row level security;
revoke all on table public.v2_study_plan from public, anon, authenticated, service_role;

create or replace function public.v2_study_plan_item_valid(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'null' or (
    jsonb_typeof(p) = 'object'
    and jsonb_typeof(p->'title') = 'string' and length(btrim(p->>'title')) between 1 and 160
    and case p->>'kind'
      when 'session' then (select count(*) from jsonb_object_keys(p)) = 4 and p->>'section' in ('quant', 'verbal', 'di')
        and jsonb_typeof(p->'number') = 'number' and (p->>'number') ~ '^[1-9][0-9]?$'
      when 'mock' then (select count(*) from jsonb_object_keys(p)) = 2
      when 'event' then (select count(*) from jsonb_object_keys(p)) = 2
      else false end);
$$;

create or replace function public.v2_study_plan_valid(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare w jsonb; i jsonb; items jsonb; k text; seen text[] := '{}';
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 40000
     or (select array_agg(x order by x) from jsonb_object_keys(p) x) <> array['firstFriday', 'weeks'] then return false; end if;
  if jsonb_typeof(p->'firstFriday') <> 'string' or (p->>'firstFriday') !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
  begin
    if extract(isodow from (p->>'firstFriday')::date) <> 5 or to_char((p->>'firstFriday')::date, 'YYYY-MM-DD') <> p->>'firstFriday' then return false; end if;
  exception when others then return false;
  end;
  if jsonb_typeof(p->'weeks') <> 'array' or jsonb_array_length(p->'weeks') not between 2 and 30 then return false; end if;
  for w in select jsonb_array_elements(p->'weeks') loop
    if jsonb_typeof(w) <> 'object' or (select count(*) from jsonb_object_keys(w)) <> 2 then return false; end if;
    if w->>'layout' = 'whole' and w ? 'whole' then items := jsonb_build_array(w->'whole');
    elsif w->>'layout' = 'days' and jsonb_typeof(w->'days') = 'array' and jsonb_array_length(w->'days') = 3 then items := w->'days';
    else return false; end if;
    for i in select jsonb_array_elements(items) loop
      if not public.v2_study_plan_item_valid(i) then return false; end if;
      if i->>'kind' = 'session' then
        k := (i->>'section') || ':' || (i->>'number');
        if k = any(seen) then return false; end if; -- each session appears once
        seen := seen || k;
      end if;
    end loop;
  end loop;
  return true;
end; $$;

-- Any signed-in user reads the plan; null until an Admin first saves it.
create or replace function public.get_v2_study_plan()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then null else
    (select jsonb_build_object('revision', revision, 'plan', document, 'updatedAt', updated_at) from public.v2_study_plan) end;
$$;

create or replace function public.save_v2_study_plan(p_plan jsonb, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_current integer; v_row public.v2_study_plan;
begin
  perform public.v2_require_active_admin();
  if not public.v2_study_plan_valid(p_plan) then raise exception 'The Study Plan is invalid' using errcode = '22023'; end if;
  select revision into v_current from public.v2_study_plan for update;
  if coalesce(v_current, 0) is distinct from p_expected_revision then
    raise exception 'The Study Plan was changed by another save; reload to see it' using errcode = 'PT409';
  end if;
  if v_current is null then
    insert into public.v2_study_plan(document, revision, actor_id) values (p_plan, 1, auth.uid()) returning * into v_row;
  else
    update public.v2_study_plan set document = p_plan, revision = revision + 1, actor_id = auth.uid(), updated_at = statement_timestamp()
    returning * into v_row;
  end if;
  return jsonb_build_object('revision', v_row.revision, 'plan', v_row.document, 'updatedAt', v_row.updated_at);
end; $$;

revoke all on function public.v2_study_plan_item_valid(jsonb), public.v2_study_plan_valid(jsonb),
  public.get_v2_study_plan(), public.save_v2_study_plan(jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_v2_study_plan(), public.save_v2_study_plan(jsonb, integer) to authenticated;

commit;
