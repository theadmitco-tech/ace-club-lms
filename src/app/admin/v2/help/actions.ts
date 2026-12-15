'use server';
import { revalidatePath } from 'next/cache';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { saveV2HelpContent, type V2HelpSaveResult } from '@/lib/server/v2Help';

/** Saves the Help page; students see it on their next page load. */
export async function saveHelpContentAction(content: unknown, expectedRevision: unknown): Promise<V2HelpSaveResult> {
  await requirePortalRole('admin');
  const result = await saveV2HelpContent(content, expectedRevision);
  if (result.status === 'saved') { revalidatePath('/help'); revalidatePath('/admin/v2/help'); }
  return result;
}
