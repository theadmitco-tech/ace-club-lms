-- The Study Plan accepts any number of classes in a week.
-- Weeks become lists: { items: [item, ...] }. Plans saved earlier, with three days or one whole-week
-- item per week, remain readable and savable. The check now only confirms that the document is a
-- plan; empty weeks, any number of classes and a session placed in more than one week are kept as
-- Admin arranged them. The application cleans each class before saving.
-- Document: { firstFriday: 'YYYY-MM-DD', weeks: [ week 0 (before the course), week 1, ... ] } (1–52 weeks)
--   week: { items: [item, ... up to 40] } | { layout: 'days', days: [item|null, ...] } | { layout: 'whole', whole: item|null }
--   item: { kind: 'session', section: quant|verbal|di, number: 1-99, title } | { kind: 'mock'|'event', title }
begin;

create or replace function public.v2_study_plan_item_valid(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) = 'null' then return true; end if;
  if jsonb_typeof(p) <> 'object' or jsonb_typeof(p->'title') is distinct from 'string'
     or length(btrim(p->>'title')) not between 1 and 200 then return false; end if;
  if p->>'kind' = 'session' then
    return p->>'section' in ('quant', 'verbal', 'di')
      and jsonb_typeof(p->'number') = 'number' and (p->>'number') ~ '^[1-9][0-9]?$';
  end if;
  return p->>'kind' in ('mock', 'event');
end; $$;

create or replace function public.v2_study_plan_valid(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare w jsonb; i jsonb; items jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 400000 then return false; end if;
  if jsonb_typeof(p->'weeks') is distinct from 'array' or jsonb_array_length(p->'weeks') not between 1 and 52 then return false; end if;
  for w in select value from jsonb_array_elements(p->'weeks') loop
    if jsonb_typeof(w) <> 'object' then return false; end if;
    if jsonb_typeof(w->'items') = 'array' then items := w->'items';
    elsif jsonb_typeof(w->'days') = 'array' then items := w->'days';
    elsif w ? 'whole' then items := jsonb_build_array(w->'whole');
    else return false; end if;
    if jsonb_array_length(items) > 40 then return false; end if;
    for i in select value from jsonb_array_elements(items) loop
      if not public.v2_study_plan_item_valid(i) then return false; end if;
    end loop;
  end loop;
  return true;
end; $$;

revoke all on function public.v2_study_plan_item_valid(jsonb), public.v2_study_plan_valid(jsonb) from public, anon, authenticated, service_role;

commit;
