import 'server-only';

import { unstable_cache } from 'next/cache';
import { NotionAPI } from 'notion-client';
import type { ExtendedRecordMap } from 'notion-types';
import { normalizeNotionRecordMap } from '@/lib/notionRecordMap';
import { hasV2ReadingContent } from '@/lib/v2ReadingPreview';

// Notion refuses requests whose User-Agent is Node's default ("node") with 403, which is why every
// server-side read used to fail. A plain browser-style identifier is accepted.
const READER_HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; AceClubReader/1.0)' };

class NotionPageError extends Error {
  constructor(readonly reason: 'unpublished' | 'empty' | 'unavailable') { super(reason); }
}

async function fetchPublicPage(pageId: string): Promise<ExtendedRecordMap> {
  let raw: ExtendedRecordMap;
  try {
    raw = await new NotionAPI({ ofetchOptions: { timeout: 10000, retry: 1, headers: READER_HEADERS } })
      .getPage(pageId, { fetchRelationPages: false, throwOnCollectionErrors: false });
  } catch (error) {
    const status = Number((error as { statusCode?: unknown; status?: unknown }).statusCode ?? (error as { status?: unknown }).status);
    // Notion answers 400/403/404 for pages that don't exist, or an empty page record (reported by the
    // client as "Notion page not found") for pages that aren't published, were deleted or sit in a
    // private workspace.
    const notFound = String((error as { message?: unknown } | null)?.message ?? '').startsWith('Notion page not found');
    throw new NotionPageError(notFound || [400, 401, 403, 404].includes(status) ? 'unpublished' : 'unavailable');
  }
  const recordMap = normalizeNotionRecordMap(raw);
  if (!hasV2ReadingContent(recordMap, pageId)) throw new NotionPageError('empty');
  return recordMap;
}

// Published readings rarely change; caching keeps students' page views from reaching Notion each time.
// Failures are not cached, so a page published later appears on the next request.
const cachedPublicPage = unstable_cache(fetchPublicPage, ['notion-public-page-v2'], { revalidate: 900, tags: ['notion-pages'] });

/** The published Notion page's content, for rendering on this site. Throws when it can't be read. */
export function loadPublicNotionPage(pageId: string): Promise<ExtendedRecordMap> {
  if (!/^[a-f0-9]{32}$/.test(pageId)) return Promise.reject(new NotionPageError('unpublished'));
  return cachedPublicPage(pageId);
}

export type NotionPageCheck = 'readable' | 'unpublished' | 'empty' | 'unavailable';
/** Whether students can read this page: published with content, not published, empty, or Notion couldn't be reached. */
export async function checkPublicNotionPage(pageId: string): Promise<NotionPageCheck> {
  try { await loadPublicNotionPage(pageId); return 'readable'; }
  catch (error) { return error instanceof NotionPageError ? error.reason : 'unavailable'; }
}

/** HTTP status for a failed read: 422 when the page itself is the problem, 502 when Notion couldn't be reached. */
export function notionFailureStatus(error: unknown): 422 | 502 {
  return error instanceof NotionPageError && error.reason !== 'unavailable' ? 422 : 502;
}
