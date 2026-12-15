-- Help page content that Admin edits: the common questions and the programme team's contact details.
-- Until the first save, the application shows its built-in questions. Saves are checked against the
-- revision the Admin opened, so two Admin tabs cannot overwrite each other unnoticed.
-- Document: { questions: [{ question, answer }], email: '' | address, phone: '' | number }
begin;

create table public.v2_help_content (
  id boolean primary key default true check (id),
  document jsonb not null,
  revision integer not null check (revision > 0),
  actor_id uuid not null references public.profiles(id),
  updated_at timestamptz not null default statement_timestamp()
);
alter table public.v2_help_content enable row level security;
revoke all on table public.v2_help_content from public, anon, authenticated, service_role;

create or replace function public.v2_help_content_valid(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare q jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 100000
     or (select array_agg(x order by x) from jsonb_object_keys(p) x) <> array['email', 'phone', 'questions'] then return false; end if;
  if jsonb_typeof(p->'email') <> 'string' or (p->>'email' <> '' and (length(p->>'email') > 200 or p->>'email' !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')) then return false; end if;
  if jsonb_typeof(p->'phone') <> 'string' or (p->>'phone' <> '' and p->>'phone' !~ '^\+?[0-9][0-9 ()-]{5,28}[0-9]$') then return false; end if;
  if jsonb_typeof(p->'questions') <> 'array' or jsonb_array_length(p->'questions') > 40 then return false; end if;
  for q in select jsonb_array_elements(p->'questions') loop
    if jsonb_typeof(q) <> 'object' or (select array_agg(x order by x) from jsonb_object_keys(q) x) <> array['answer', 'question']
       or jsonb_typeof(q->'question') <> 'string' or length(btrim(q->>'question')) not between 1 and 200
       or jsonb_typeof(q->'answer') <> 'string' or length(btrim(q->>'answer')) not between 1 and 2000 then return false; end if;
  end loop;
  return true;
end; $$;

-- Any signed-in user reads the content; null until an Admin first saves it.
create or replace function public.get_v2_help_content()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then null else
    (select jsonb_build_object('revision', revision, 'content', document, 'updatedAt', updated_at) from public.v2_help_content) end;
$$;

create or replace function public.save_v2_help_content(p_content jsonb, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_current integer; v_row public.v2_help_content;
begin
  perform public.v2_require_active_admin();
  if not public.v2_help_content_valid(p_content) then raise exception 'The Help content is invalid' using errcode = '22023'; end if;
  select revision into v_current from public.v2_help_content for update;
  if coalesce(v_current, 0) is distinct from p_expected_revision then
    raise exception 'The Help content was changed by another save; reload to see it' using errcode = 'PT409';
  end if;
  if v_current is null then
    insert into public.v2_help_content(document, revision, actor_id) values (p_content, 1, auth.uid()) returning * into v_row;
  else
    update public.v2_help_content set document = p_content, revision = revision + 1, actor_id = auth.uid(), updated_at = statement_timestamp()
    returning * into v_row;
  end if;
  return jsonb_build_object('revision', v_row.revision, 'content', v_row.document, 'updatedAt', v_row.updated_at);
end; $$;

revoke all on function public.v2_help_content_valid(jsonb), public.get_v2_help_content(), public.save_v2_help_content(jsonb, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.get_v2_help_content(), public.save_v2_help_content(jsonb, integer) to authenticated;

commit;
