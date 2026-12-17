import { isV2LearningEnabled } from '@/lib/server/v2LearningFeature';
import { isV2MeetingBatchId } from '@/lib/v2Meetings';
import { NextRequest, NextResponse } from 'next/server';
import { loadPublicNotionPage, notionFailureStatus } from '@/lib/server/notionPages';
import { getMyV2PublishedCourse } from '@/lib/server/v2StudentDelivery';
import { v2ReadingPageId } from '@/lib/v2ReadingPreview';

export const dynamic = 'force-dynamic';
const headers = {'Cache-Control':'private, no-store','Vary':'Cookie'};
export async function GET(request: NextRequest) {
  const pageId = request.nextUrl.searchParams.get('pageId');
  const learningEnabled = isV2LearningEnabled();
  const sessionKey = request.nextUrl.searchParams.get('sessionKey');
  if (!pageId || !/^[a-f0-9]{32}$/.test(pageId) || request.nextUrl.searchParams.getAll('pageId').length !== 1
    || request.nextUrl.searchParams.getAll('batchId').length !== 1
    || (learningEnabled && (!isV2MeetingBatchId(sessionKey) || request.nextUrl.searchParams.getAll('sessionKey').length !== 1))
    || [...request.nextUrl.searchParams.keys()].some((key) => !(learningEnabled ? ['pageId','batchId','sessionKey'] : ['pageId','batchId']).includes(key))) return NextResponse.json({error:'Reading unavailable'},{status:404,headers});
  const course = await getMyV2PublishedCourse(request.nextUrl.searchParams.get('batchId'));
  const allowed = course?.sessions.some((session) => (!learningEnabled || session.key === sessionKey) && [...session.content.preSessionReads,...session.content.postSessionReads,...session.content.materials]
    .some((item) => v2ReadingPageId(item.url) === pageId));
  if (!allowed) return NextResponse.json({error:'Reading unavailable'},{status:404,headers});
  try {
    return NextResponse.json(await loadPublicNotionPage(pageId),{headers});
  } catch (error) { return NextResponse.json({error:'Reading could not be loaded'},{status:notionFailureStatus(error),headers}); }
}
