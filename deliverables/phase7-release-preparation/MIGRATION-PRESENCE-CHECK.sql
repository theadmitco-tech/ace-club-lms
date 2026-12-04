-- Read-only: which of the 30 release migrations are already installed in this database.
-- Migrations applied through the SQL Editor are not recorded in the Supabase migration ledger,
-- so each is identified by an object it first introduces. Five migrations only replace functions
-- created earlier and have no object of their own; they are reported as "with neighbours".
-- Migration 29 is idempotent (it replaces its own functions and inserts its one row only when
-- absent), and it was applied to Production early on 4 December, so it never changes the decision.
-- Nothing is written; the transaction is rolled back.
rollback;
begin read only;
set local statement_timeout = '15s';
with marker(n, version, kind, name) as (values
  (1, '20261018090000', 'function', 'get_my_v2_access'),
  (2, '20261019090000', 'function', 'save_v2_template_draft'),
  (3, '20261019100000', 'function', 'build_v2_batch_draft'),
  (4, '20261019110000', 'function', 'read_v2_meeting_draft'),
  (5, '20261020090000', 'none', null),
  (6, '20261020100000', 'function', 'build_v2_batch_publication'),
  (7, '20261025100000', 'function', 'get_my_v2_batch_schedules'),
  (8, '20261102100000', 'none', null),
  (9, '20261102110000', 'function', 'get_my_v2_meeting'),
  (10, '20261102120000', 'function', 'apply_v2_content_import'),
  (11, '20261102130000', 'function', 'save_v2_publication_scope'),
  (12, '20261102170000', 'function', 'begin_v2_recording_watch'),
  (13, '20261103090000', 'function', 'list_v2_content_workspace'),
  (14, '20261103091000', 'bucket', 'v2-course-content'),
  (15, '20261103100000', 'none', null),
  (16, '20261103110000', 'none', null),
  (17, '20261103120000', 'none', null),
  (18, '20261113090000', 'function', 'list_v2_sales_catalogue'),
  (19, '20261113100000', 'function', 'claim_v2_checkout_order'),
  (20, '20261113110000', 'function', 'list_v2_checkout_exceptions'),
  (21, '20261120100000', 'function', 'assert_v2_completed_class_preservation'),
  (22, '20261120110000', 'function', 'list_v2_batch_archives'),
  (23, '20261121100000', 'function', 'link_v2_batch_curriculum'),
  (24, '20261125100000', 'function', 'record_v2_tally_feedback'),
  (25, '20261125110000', 'function', 'get_my_v2_mocks'),
  (26, '20261128100000', 'function', 'update_my_v2_worksheet_log'),
  (27, '20261128110000', 'function', 'get_my_v2_live_schedule'),
  (28, '20261128120000', 'function', 'consume_v2_payment_request'),
  (29, '20261204100000', 'rerunnable', 'set_v2_worksheet_question_count'),
  (30, '20261204110000', 'function', 'set_v2_batch_seat_limit')
), checked as (
  -- Every reference is qualified: storage.buckets has its own "name" column.
  select m.n, m.version, m.kind, m.name, case
    when m.kind in ('function', 'rerunnable') then exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = m.name)
    when m.kind = 'bucket' then exists (select 1 from storage.buckets b where b.id = m.name)
  end as present
  from marker m
)
select n, version, coalesce(name, '(replaces earlier functions)') as marker,
  case when present is null then 'with neighbours' when kind = 'rerunnable' then (case when present then 'PRESENT (safe to re-run)' else 'missing (safe to re-run)' end) when present then 'PRESENT' else 'missing' end as status,
  case
    when (select bool_and(not present) from checked where present is not null and kind <> 'rerunnable') then 'All markers missing: apply all 30 in order.'
    when (select bool_and(present) from checked where present is not null and kind <> 'rerunnable') then 'All markers present: nothing to apply.'
    else 'Mixed: stop and send this output to Engineering.'
  end as decision
from checked order by n;
rollback;
