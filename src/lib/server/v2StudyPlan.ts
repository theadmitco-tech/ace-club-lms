import 'server-only';
import { createClient } from '@/utils/supabase/server';
import { listV2BatchDrafts } from './v2Batches';
import { readContentWorkspace } from './v2ContentPublishing';
import { courseReadmePosition } from '@/lib/v2CourseReadmes';
import { parseV2StudyPlan, V2_DEFAULT_STUDY_PLAN, type V2LibrarySession, type V2StudyPlan, type V2StudyPlanRecord, type V2StudyPlanSection } from '@/lib/v2StudyPlan';

const toRecord = (data: unknown): V2StudyPlanRecord | null => {
  const row = data as Record<string, unknown> | null;
  const plan = row ? parseV2StudyPlan(row.plan) : null;
  return row && plan && Number.isInteger(row.revision) && (row.revision as number) > 0
    ? { revision: row.revision as number, plan, updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : null } : null;
};

/** The saved Study Plan (revision 0 and the built-in timetable before the first save), or null when it can't be read. */
export async function readV2StudyPlan(): Promise<V2StudyPlanRecord | null> {
  try {
    const { data, error } = await (await createClient()).rpc('get_v2_study_plan');
    if (error) return null;
    return data === null ? { revision: 0, plan: V2_DEFAULT_STUDY_PLAN, updatedAt: null } : toRecord(data);
  } catch { return null; }
}

export type V2StudyPlanSaveResult = { status: 'saved'; record: V2StudyPlanRecord } | { status: 'conflict' | 'error'; message: string };

/** Saves the whole plan if nobody saved since the given revision. Admin only (checked by the database). */
export async function saveV2StudyPlan(value: unknown, expectedRevision: unknown): Promise<V2StudyPlanSaveResult> {
  const plan: V2StudyPlan | null = parseV2StudyPlan(value);
  if (!plan || !Number.isInteger(expectedRevision) || (expectedRevision as number) < 0) return { status: 'error', message: 'The Study Plan is incomplete. Reload and try again.' };
  try {
    const { data, error } = await (await createClient()).rpc('save_v2_study_plan', { p_plan: plan, p_expected_revision: expectedRevision });
    if (error?.code === 'PT409' || error?.code === '23505') return { status: 'conflict', message: 'Another save changed the Study Plan after this page opened. Reload to see it, then make your changes again.' };
    if (error?.code === '42501') return { status: 'error', message: 'The Study Plan could not be saved: this account is not an active Admin. Sign out and back in, then try again.' };
    if (error?.code === '22023') return { status: 'error', message: 'The Study Plan could not be saved: the database rejected the plan as invalid. Reload and try again.' };
    if (error) {
      // Unexpected failures carry the database's own explanation, so the cause can be found from the report.
      console.error('Study Plan save failed', { code: error.code, message: error.message, details: error.details, hint: error.hint });
      const reason = [error.message, error.details].filter(Boolean).join(' ').slice(0, 300);
      return { status: 'error', message: `The Study Plan could not be saved (database error ${error.code || 'unknown'}${reason ? `: ${reason}` : ''}). Reload and try again.` };
    }
    const record = toRecord(data);
    return record ? { status: 'saved', record } : { status: 'error', message: 'The save could not be confirmed. Reload to check.' };
  } catch { return { status: 'error', message: 'The Study Plan could not be saved. Check your connection and try again.' }; }
}

/**
 * Sessions of the three shared libraries, as saved in Course content, for placing in weeks. Admin only.
 * A session renamed in Course content shows its published name, as students see it.
 */
export async function readV2LibrarySessions(): Promise<V2LibrarySession[] | null> {
  try {
    const [drafts, sources, workspace] = await Promise.all([listV2BatchDrafts(), (await createClient()).from('v2_library_sources').select('section,batch_id'), readContentWorkspace()]);
    if (drafts.status !== 'ready' || sources.error || !sources.data) return null;
    return sources.data.flatMap(source => {
      const section = source.section as V2StudyPlanSection;
      const draft = drafts.drafts.find(item => item.id === source.batch_id);
      const published = new Map((workspace?.courses.find(course => course.batchId === source.batch_id)?.anchors ?? []).map(session => [session.key, session.title]));
      return (draft?.sessions ?? []).filter(session => session.section === section && !courseReadmePosition(session.key))
        .map(session => ({ section, key: session.key, title: published.get(session.key) || session.title }));
    });
  } catch { return null; }
}
