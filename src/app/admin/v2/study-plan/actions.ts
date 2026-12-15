'use server';
import { revalidatePath } from 'next/cache';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { saveV2StudyPlan, type V2StudyPlanSaveResult } from '@/lib/server/v2StudyPlan';

/** Saves the Study Plan; students see it on their next page load. */
export async function saveStudyPlanAction(plan: unknown, expectedRevision: unknown): Promise<V2StudyPlanSaveResult> {
  await requirePortalRole('admin');
  const result = await saveV2StudyPlan(plan, expectedRevision);
  if (result.status === 'saved') { revalidatePath('/study-plan'); revalidatePath('/admin/v2/study-plan'); }
  return result;
}
