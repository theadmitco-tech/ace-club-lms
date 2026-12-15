'use server';
import { revalidatePath } from 'next/cache';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { deleteMyMockLog, saveMyMockLog, type MockSaveResult } from '@/lib/server/mockLogs';
import { validateMockLog, type MockLogInput } from '@/lib/mockLogs';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export async function saveMockLogAction(id: string | null, input: MockLogInput): Promise<MockSaveResult> {
  await requirePortalRole('student');
  if (Object.keys(validateMockLog(input, today())).length) return { status: 'error', message: 'Some fields need attention. Check the highlighted fields and try again.' };
  const result = await saveMyMockLog(id, input);
  if (result.status === 'saved') { revalidatePath('/mocks'); revalidatePath('/admin/v2/mocks', 'layout'); }
  return result;
}

export async function deleteMockLogAction(id: string): Promise<boolean> {
  await requirePortalRole('student');
  const deleted = await deleteMyMockLog(id);
  if (deleted) { revalidatePath('/mocks'); revalidatePath('/admin/v2/mocks', 'layout'); }
  return deleted;
}
