import 'server-only';
import { createClient } from '@/utils/supabase/server';
import { parseMockLogs, type MockLog, type MockLogInput } from '@/lib/mockLogs';

/** The signed-in student's logs, oldest first; null when they can't be loaded. */
export async function listMyMockLogs(): Promise<MockLog[] | null> {
  try {
    const { data, error } = await (await createClient()).rpc('list_my_mock_logs');
    return error ? null : parseMockLogs(data);
  } catch { return null; }
}

export type MockSaveResult = { status: 'saved'; id: string } | { status: 'error'; message: string };
export async function saveMyMockLog(id: string | null, input: MockLogInput): Promise<MockSaveResult> {
  try {
    const { data, error } = await (await createClient()).rpc('save_my_mock_log', { p_id: id, p_log: input });
    if (error) return { status: 'error', message: error.code === 'P0002' ? 'This test was removed in another tab. Reload to see your latest list.' : 'The test couldn’t be saved. Check the highlighted fields and try again.' };
    return { status: 'saved', id: String(data) };
  } catch { return { status: 'error', message: 'The test couldn’t be saved. Check your connection and try again.' }; }
}

export async function deleteMyMockLog(id: string): Promise<boolean> {
  try { return !(await (await createClient()).rpc('delete_my_mock_log', { p_id: id })).error; } catch { return false; }
}

export type AdminMockStudent = { id: string; name: string; email: string; batchIds: string[] };
/** Every active student with their active batches, and every logged test; read-only for Admins. */
export async function listAdminMockLogs(): Promise<{ students: AdminMockStudent[]; logs: MockLog[] } | null> {
  try {
    const { data, error } = await (await createClient()).rpc('list_admin_mock_logs');
    const value = data as { students?: unknown; logs?: unknown } | null;
    if (error || !value || !Array.isArray(value.students)) return null;
    const students = (value.students as Record<string, unknown>[]).flatMap(s => typeof s?.id === 'string' ? [{
      id: s.id, name: typeof s.name === 'string' && s.name.trim() ? s.name : typeof s.email === 'string' ? s.email : 'Student',
      email: typeof s.email === 'string' ? s.email : '', batchIds: Array.isArray(s.batchIds) ? s.batchIds.filter((b): b is string => typeof b === 'string') : [],
    }] : []);
    return { students, logs: parseMockLogs(value.logs) };
  } catch { return null; }
}
