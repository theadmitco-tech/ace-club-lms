import 'server-only';
import { createClient } from '@/utils/supabase/server';
import { getPortalIdentity } from './portalAuthorization';
import { isV2LearningEnabled } from './v2LearningFeature';
import { isV2MeetingBatchId } from '@/lib/v2Meetings';
import { isV2PublishedCourse, type V2PublishedCourse } from '@/lib/v2StudentDelivery';
import { validContentDocument, validContentPlacements, type ContentWorkspace, type ContentPlacementView } from '@/lib/v2ContentPublishing';
export function isV2ContentPublishingEnabled() { return isV2LearningEnabled() && process.env.V2_CONTENT_PUBLISHING_ENABLED === 'true'; }
export class ContentConflictError extends Error {
  constructor() { super('The content or course scope changed. Reload and review again.'); this.name='ContentConflictError'; }
}
export async function contentOperation(action: string, input: Record<string, unknown>) {
  if (!isV2ContentPublishingEnabled() || (await getPortalIdentity())?.role !== 'admin') throw new Error('Active Admin content access required.');
  const revision = Number.isInteger(input.revision) && Number(input.revision) >= 0 && Number(input.revision) <= 2147483645;
  const id = isV2MeetingBatchId(input.id);
  let name: string, args: Record<string, unknown>;
  if (action === 'workspace') { name='list_v2_content_workspace';args={}; }
  else if (action === 'save' && id && revision && isV2MeetingBatchId(input.requestId) && validContentDocument(input.document)) {
    name='save_v2_content_item';args={p_id:input.id,p_expected_revision:input.revision,p_request_id:input.requestId,p_document:input.document};
  } else if (action === 'scope' && id && revision && ['publish','unpublish','delete'].includes(String(input.action))) {
    name='v2_content_scope';args={p_id:input.id,p_revision:input.revision,p_action:input.action};
  } else if (action === 'confirm' && id && revision && isV2MeetingBatchId(input.requestId) && typeof input.fingerprint==='string' && /^[a-f0-9]{64}$/.test(input.fingerprint) && ['publish','unpublish','delete'].includes(String(input.action))) {
    name='publish_v2_content_item';args={p_id:input.id,p_revision:input.revision,p_action:input.action,p_request_id:input.requestId,p_fingerprint:input.fingerprint};
  } else if (action === 'questionCounts' && Array.isArray(input.urls) && input.urls.length <= 500 && input.urls.every(u => typeof u === 'string' && u.length > 0 && u.length <= 2048)) {
    name='get_v2_worksheet_question_counts';args={p_urls:input.urls};
  } else if (action === 'setQuestionCount' && typeof input.url === 'string' && input.url.length > 0 && input.url.length <= 2048 && typeof input.title === 'string'
    && Number.isInteger(input.count) && Number(input.count) >= 1 && Number(input.count) <= 300) {
    const {data,error}=await (await createClient()).rpc('set_v2_worksheet_question_count',{p_url:input.url,p_title:input.title.slice(0,200),p_count:input.count});
    // The database explains a count below a logged question; other failures stay generic.
    if(error) throw new Error(/logged question \d+/.test(error.message ?? '') ? error.message : 'The question count could not be saved. Check Admin access and try again.');
    return data;
  } else throw new Error('The content request is invalid.');
  const {data,error}=await (await createClient()).rpc(name,args);
  if(error?.code==='PT409' || error?.code==='40001') throw new ContentConflictError();
  if(error || !data) throw new Error('The action could not be confirmed. Check the source, current course scope and Admin access.');
  if (action === 'workspace' && Array.isArray(data.courses) && Array.isArray(data.items)) {
    const sources = await (await createClient()).from('v2_library_sources').select('section,batch_id');
    if (sources.error) throw new Error('Shared library settings could not be loaded.');
    if (sources.data?.length === 3) {
      const ids = new Set(sources.data.map(source => source.batch_id));
      return { ...data, courses: data.courses.filter((course: ContentWorkspace['courses'][number]) => ids.has(course.batchId)), items: data.items.filter((item: ContentWorkspace['items'][number]) => item.document.targets.some(target => ids.has(target.batchId))) };
    }
  }
  return data;
}
export async function readContentWorkspace(): Promise<ContentWorkspace | null> {
  try { const data=await contentOperation('workspace',{});return Array.isArray(data.items) && Array.isArray(data.courses) ? data as ContentWorkspace : null; } catch { return null; }
}
export async function readContentPreview(batchId: string,itemId: string | null,revision: number | null) {
  try {
    if (!isV2ContentPublishingEnabled() || (await getPortalIdentity())?.role !== 'admin' || !isV2MeetingBatchId(batchId)
      || itemId!==null && (!isV2MeetingBatchId(itemId)||!Number.isInteger(revision)||Number(revision)<1)) return null;
    const {data,error}=await (await createClient()).rpc('read_v2_content_preview',{p_batch_id:batchId,p_item_id:itemId,p_revision:revision});
    return !error && data && isV2PublishedCourse(data.course) && validContentPlacements(data.placements) ? {course:data.course as V2PublishedCourse,placements:data.placements as ContentPlacementView[]} : null;
  } catch { return null; }
}
export async function readMyContentPlacements(batchId: string) {
  if (!isV2ContentPublishingEnabled()) return [];
  if ((await getPortalIdentity())?.role!=='student') return [];
  const {data,error}=await (await createClient()).rpc('get_my_v2_content_placements',{p_batch_id:batchId});
  return !error && validContentPlacements(data) ? data : null;
}
