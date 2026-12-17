import 'server-only';

import { extractNotionPageId } from '@/lib/notion';
import { isV2NotionHost, v2NotionPublicLinks } from '@/lib/v2ReadingPreview';
import { checkPublicNotionPage, type NotionPageCheck } from '@/lib/server/notionPages';
import { createClient } from '@/utils/supabase/server';

export type ReadingUse = { title: string; where: string };
export type ReadingCheckRow = { pageId: string; publicUrl: string | null; status: NotionPageCheck; uses: ReadingUse[] };
export type ReadingCheck = { rows: ReadingCheckRow[]; sourcesFailed: string[]; checkedAt: number };

const notionUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const candidate = (value.match(/src=["']([^"']+)["']/i)?.[1] ?? value).replaceAll('&amp;', '&').trim();
  try { const url = new URL(candidate); return url.protocol === 'https:' && isV2NotionHost(url.hostname) ? url.toString() : null; } catch { return null; }
};

/** Every Notion link in a batch document, with the nearest session title for context. */
function collectFromDocument(node: unknown, where: string, out: { url: string; title: string; where: string }[], session = '') {
  if (Array.isArray(node)) { for (const item of node) collectFromDocument(item, where, out, session); return; }
  if (!node || typeof node !== 'object') return;
  const record = node as Record<string, unknown>;
  const here = Array.isArray(record.content) || (record.content && typeof record.content === 'object') ? String(record.title ?? session) : session;
  const url = notionUrl(record.url);
  if (url) out.push({ url, title: String(record.title ?? 'Reading'), where: here ? `${where} · ${here}` : where });
  for (const [key, value] of Object.entries(record)) if (key !== 'url') collectFromDocument(value, where, out, here);
}

async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await run(items[index]); }
  }));
  return results;
}

/**
 * Checks that every Notion reading students can be given is published and has content. Reads the
 * existing portal's materials, the master curriculum and each V2 batch's latest revision.
 */
export async function runReadingCheck(): Promise<ReadingCheck> {
  const supabase = await createClient();
  const found: { url: string; title: string; where: string }[] = [];
  const sourcesFailed: string[] = [];

  const [materials, master, batches] = await Promise.all([
    supabase.from('materials').select('title, notion_url, session_id').not('notion_url', 'is', null),
    supabase.from('master_materials').select('title, notion_url, master_session_id').not('notion_url', 'is', null),
    supabase.from('v2_course_batch_revisions').select('batch_id, revision, document').order('revision', { ascending: false }),
  ]);
  if (materials.error || !Array.isArray(materials.data)) sourcesFailed.push('Existing portal materials');
  else {
    const sessionIds = [...new Set(materials.data.map(m => m.session_id).filter(Boolean))];
    const sessions = sessionIds.length ? await supabase.from('sessions').select('id, title').in('id', sessionIds) : { data: [] as { id: string; title: string }[] };
    const titleOf = new Map((sessions.data ?? []).map(s => [s.id, s.title]));
    for (const m of materials.data) { const url = notionUrl(m.notion_url); if (url) found.push({ url, title: m.title, where: `Existing portal · ${titleOf.get(m.session_id) ?? 'Session'}` }); }
  }
  if (master.error || !Array.isArray(master.data)) sourcesFailed.push('Master curriculum');
  else for (const m of master.data) { const url = notionUrl(m.notion_url); if (url) found.push({ url, title: m.title, where: 'Master curriculum' }); }
  if (batches.error || !Array.isArray(batches.data)) sourcesFailed.push('Course batches');
  else {
    const latest = new Map<string, unknown>();
    for (const row of batches.data) if (!latest.has(row.batch_id)) latest.set(row.batch_id, row.document);
    for (const document of latest.values()) {
      const title = document && typeof document === 'object' ? String((document as { title?: unknown }).title ?? 'Batch') : 'Batch';
      collectFromDocument((document as { sessions?: unknown } | null)?.sessions ?? [], title, found);
    }
  }

  const byPage = new Map<string, ReadingCheckRow>();
  for (const item of found) {
    const pageId = extractNotionPageId(item.url);
    if (!pageId) continue;
    const row = byPage.get(pageId) ?? { pageId, publicUrl: v2NotionPublicLinks(item.url)?.page ?? null, status: 'readable' as NotionPageCheck, uses: [] };
    if (!row.uses.some(use => use.title === item.title && use.where === item.where)) row.uses.push({ title: item.title, where: item.where });
    byPage.set(pageId, row);
  }
  const rows = [...byPage.values()];
  const statuses = await mapLimit(rows, 5, row => checkPublicNotionPage(row.pageId));
  rows.forEach((row, index) => { row.status = statuses[index]; });
  const order: Record<NotionPageCheck, number> = { unpublished: 0, empty: 1, unavailable: 2, readable: 3 };
  rows.sort((a, b) => order[a.status] - order[b.status] || a.uses[0].title.localeCompare(b.uses[0].title));
  return { rows, sourcesFailed, checkedAt: Date.now() };
}
