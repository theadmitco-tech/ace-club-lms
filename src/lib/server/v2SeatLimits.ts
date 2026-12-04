import 'server-only';
import { createClient } from '@/utils/supabase/server';
import { isV2MeetingBatchId } from '@/lib/v2Meetings';

export type V2SeatLimit = { limit: number; taken: number };
const isSeatLimit = (value: unknown): value is V2SeatLimit => {
  const row = value as Record<string, unknown> | null;
  return !!row && Number.isInteger(row.limit) && Number.isInteger(row.taken);
};

/** A batch's live seat limit (eight unless an Admin changed it) and the seats taken or held now. Admin only. */
export async function getV2BatchSeatLimit(batchId: string): Promise<V2SeatLimit | null> {
  if (!isV2MeetingBatchId(batchId)) return null;
  try {
    const { data, error } = await (await createClient()).rpc('get_v2_batch_seat_limit', { p_batch: batchId });
    return !error && isSeatLimit(data) ? data : null;
  } catch { return null; }
}

/** Sets a batch's live seat limit; it can't go below the seats already taken or being paid for. */
export async function setV2BatchSeatLimit(batchId: string, limit: number): Promise<{ status: 'success'; value: V2SeatLimit } | { status: 'error'; message: string }> {
  if (!isV2MeetingBatchId(batchId) || !Number.isInteger(limit) || limit < 1 || limit > 500) return { status: 'error', message: 'Enter between 1 and 500 live seats.' };
  try {
    const { data, error } = await (await createClient()).rpc('set_v2_batch_seat_limit', { p_batch: batchId, p_limit: limit });
    if (error) return { status: 'error', message: /already taken/.test(error.message ?? '') ? `${error.message}.` : 'The seat limit could not be saved. Check Admin access and try again.' };
    return isSeatLimit(data) ? { status: 'success', value: data } : { status: 'error', message: 'The seat limit could not be confirmed. Reload and check.' };
  } catch { return { status: 'error', message: 'The seat limit could not be saved. Check your connection and try again.' }; }
}
