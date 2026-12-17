import 'server-only';

import { isV2ProductCode } from '@/lib/v2Products';
import type { V2Portal } from '@/lib/v2Portal';
import { createClient } from '@/utils/supabase/server';

const date = (value: unknown) => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));

/**
 * The signed-in student's owned products, portal end date and renewal offer. Null when signed out,
 * not a student, or the check fails; callers treat null as "unknown", never as "nothing owned".
 */
export async function getMyV2Portal(): Promise<V2Portal | null> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data, error } = await supabase.rpc('get_my_v2_portal');
    if (error || !data || typeof data !== 'object') return null;
    const { owned, expiresAt, open, renewal } = data as Record<string, unknown>;
    if (!Array.isArray(owned) || !owned.every(isV2ProductCode) || !date(expiresAt) || typeof open !== 'boolean') return null;
    let offer: V2Portal['renewal'] = null;
    if (renewal !== null && renewal !== undefined) {
      const r = renewal as Record<string, unknown>;
      if (!Number.isSafeInteger(r.amountPaise) || Number(r.amountPaise) <= 0 || r.currency !== 'INR' || !Number.isSafeInteger(r.months) || Number(r.months) < 1) return null;
      offer = { amountPaise: Number(r.amountPaise), currency: 'INR', months: Number(r.months) };
    }
    return { owned, expiresAt: expiresAt as string | null, open, renewal: offer };
  } catch { return null; }
}

/** The current monthly renewal price, shown on the course page; null if it can't be read. */
export async function loadV2RenewalPrice(): Promise<number | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.from('v2_portal_renewal_prices').select('amount_paise')
      .lte('effective_from', new Date().toISOString()).order('effective_from', { ascending: false }).limit(1).maybeSingle();
    return !error && data && Number.isSafeInteger(data.amount_paise) && data.amount_paise > 0 ? data.amount_paise : null;
  } catch { return null; }
}
