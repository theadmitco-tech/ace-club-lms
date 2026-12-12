'use server';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { createClient } from '@/utils/supabase/server';
import { isV2MeetingBatchId } from '@/lib/v2Meetings';
import { revalidatePath } from 'next/cache';
export async function endLiveBatchAction(input: { studentId: string; batchId: string; enrollmentRevision: number; liveRevision: number }) {
  await requirePortalRole('admin');
  if (!input || !isV2MeetingBatchId(input.studentId) || !isV2MeetingBatchId(input.batchId) || !Number.isInteger(input.enrollmentRevision) || input.enrollmentRevision < 0 || !Number.isInteger(input.liveRevision) || input.liveRevision < 0) return false;
  const { error } = await (await createClient()).rpc('end_v2_live_batch', { p_student: input.studentId, p_batch: input.batchId, p_enrollment_revision: input.enrollmentRevision, p_live_revision: input.liveRevision });
  if (error) return false;
  revalidatePath('/admin/v2/students', 'layout');
  revalidatePath('/schedule/v2', 'layout');
  return true;
}
