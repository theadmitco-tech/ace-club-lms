import 'server-only';
import { createClient } from '@/utils/supabase/server';
import { parseV2HelpContent, V2_DEFAULT_HELP_QUESTIONS, V2_HELP_EMAIL, V2_HELP_PHONE, type V2HelpContent, type V2HelpRecord } from '@/lib/v2Help';

/** Built-in content: the default questions and any contact details set in the deployment. */
export function defaultV2HelpContent(): V2HelpContent {
  const email = process.env.V2_SUPPORT_EMAIL?.trim() ?? '', phone = process.env.V2_SUPPORT_PHONE?.trim() ?? '';
  return { questions: V2_DEFAULT_HELP_QUESTIONS, email: V2_HELP_EMAIL.test(email) ? email : '', phone: V2_HELP_PHONE.test(phone) ? phone : '' };
}

const toRecord = (data: unknown): V2HelpRecord | null => {
  const row = data as Record<string, unknown> | null;
  const content = row ? parseV2HelpContent(row.content) : null;
  return row && content && Number.isInteger(row.revision) && (row.revision as number) > 0
    ? { revision: row.revision as number, content, updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : null } : null;
};

/** The saved Help content (revision 0 and the built-in content before the first save), or null when it can't be read. */
export async function readV2HelpContent(): Promise<V2HelpRecord | null> {
  try {
    const { data, error } = await (await createClient()).rpc('get_v2_help_content');
    if (error) return null;
    return data === null ? { revision: 0, content: defaultV2HelpContent(), updatedAt: null } : toRecord(data);
  } catch { return null; }
}

export type V2HelpSaveResult = { status: 'saved'; record: V2HelpRecord } | { status: 'conflict' | 'error'; message: string };

/** Saves all Help content if nobody saved since the given revision. Admin only (checked by the database). */
export async function saveV2HelpContent(value: unknown, expectedRevision: unknown): Promise<V2HelpSaveResult> {
  const content = parseV2HelpContent(value);
  if (!content || !Number.isInteger(expectedRevision) || (expectedRevision as number) < 0) return { status: 'error', message: 'Some Help content is incomplete. Check each question and the contact details.' };
  try {
    const { data, error } = await (await createClient()).rpc('save_v2_help_content', { p_content: content, p_expected_revision: expectedRevision });
    if (error?.code === 'PT409' || error?.code === '23505') return { status: 'conflict', message: 'Another save changed the Help page after this page opened. Reload to see it, then make your changes again.' };
    if (error) return { status: 'error', message: 'The Help page could not be saved. Check Admin access and try again.' };
    const record = toRecord(data);
    return record ? { status: 'saved', record } : { status: 'error', message: 'The save could not be confirmed. Reload to check.' };
  } catch { return { status: 'error', message: 'The Help page could not be saved. Check your connection and try again.' }; }
}
