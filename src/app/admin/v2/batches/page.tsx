import { readV2LiveMappings } from '@/lib/server/v2Learning';
import { readBatchArchives } from './archive-actions';
import { isV2ContentPublishingEnabled, readContentWorkspace } from '@/lib/server/v2ContentPublishing';
import BatchWorkspace from './BatchWorkspace';
import { AdminDraftLink as Link } from '@/components/AdminDraftNavigation';
import { notFound, redirect } from 'next/navigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2BatchAuthoringEnabled } from '@/lib/server/v2BatchFeature';
import { listV2BatchDrafts } from '@/lib/server/v2Batches';
import { listV2TemplateDrafts } from '@/lib/server/v2Templates';
import BatchDraftEditor from './BatchDraftEditor';
import PublicationPanel from './PublicationPanel';
import PublicationScopePanel from './PublicationScopePanel';
import { listV2BatchPublications } from '@/lib/server/v2Publications';
import { isV2StudentScheduleEnabled } from '@/lib/server/v2StudentScheduleFeature';
import { listV2EnrollmentOptions } from '@/lib/server/v2Enrollments';
import { readV2LiveOperations } from '@/lib/server/v2StudentDelivery';
import { readV2MeetingDraft } from '@/lib/server/v2Meetings';
import type { BatchRoster } from './BatchWorkspace';
import styles from '../templates/templates.module.css';

export default async function V2BatchesPage({searchParams}:{searchParams:Promise<{batch?:string;outline?:string;session?:string;review?:string}>}) {
  const previewWorkspace = process.env.VERCEL_ENV === 'preview';
  if (!isV2BatchAuthoringEnabled() && !previewWorkspace) notFound();
  const identity = await requirePortalRole('admin');
  const query = await searchParams ?? {};
  const [batches, templates, publications, archives, content] = await Promise.all([listV2BatchDrafts(), listV2TemplateDrafts(), listV2BatchPublications(), readBatchArchives(), isV2ContentPublishingEnabled() ? readContentWorkspace() : Promise.resolve(null)]);
  const requestedCourse = batches.drafts.find(draft => draft.id === query.batch && ['quant','verbal','di'].includes(draft.productCode) && !draft.events.some(event => event.kind === 'live'));
  if (requestedCourse && isV2ContentPublishingEnabled()) redirect(`/admin/v2/content/course/${requestedCourse.id}${query.outline === '1' ? `?edit=1${query.session ? `&session=${encodeURIComponent(query.session)}` : ''}` : ''}`);
  const curriculumDrafts = batches.drafts.map(draft => {
    const published = content?.courses?.find(course => course.batchId === draft.id);
    const enriched = {...draft,curriculumPublicationRevision:published?.publicationRevision ?? -1};
    return published && !draft.events.some(event => event.kind === 'live') ? {...enriched,sessions:published.anchors} : enriched;
  });
  // Enrolled students and live seats per live batch; missing data shows as unavailable rather than zero.
  const rosters: Record<string, BatchRoster> = {};
  if (isV2StudentScheduleEnabled() && batches.status === 'ready') await Promise.all(batches.drafts.filter(draft => draft.events.some(event => event.kind === 'live')).map(async draft => {
    const [enrollment, live, meeting, mappings] = await Promise.all([listV2EnrollmentOptions(draft.id).catch(() => null), readV2LiveOperations(draft.id).catch(() => null), readV2MeetingDraft(draft.id).catch(() => null), readV2LiveMappings(draft.id).catch(() => null)]);
    const publication = publications.status === 'ready' ? publications.publications.find(item => item.batchId === draft.id && item.state === 'published') : undefined;
    rosters[draft.id] = { enrolled: enrollment?.status === 'ready' ? enrollment.options.filter(item => item.active).length : null, liveSeats: live ? live.registrations.filter(item => item.active).length : null,
      meetLinks: meeting?.status === 'ready' ? meeting.draft.links.filter(link => link.url).map(link => link.key) : null, completed: live ? live.classes.filter(item => item.completedAt).map(item => item.eventKey) : null,
      linked: mappings && publication ? mappings.filter(item => item.publicationRevision === publication.revision).map(item => item.eventKey) : null };
  }));
  if (isV2ContentPublishingEnabled() && batches.status === 'ready' && templates.status === 'ready' && publications.status === 'ready') return <BatchWorkspace rosters={rosters} archives={archives} reviewOpen={query.review==='1'} initialSessionKey={query.session} initialBatchId={query.batch} outlineOpen={query.outline==='1'} drafts={curriculumDrafts} templates={templates.templates} publications={publications.publications} ownerId={identity.id}/>;
  return <div>
    <h1 className="admin-page-title">V2 batch drafts</h1>
    <p className="admin-page-subtitle">Review course content and its optional independent live schedule before saving. Draft batches remain private to Admins.</p>
    <Link href="/admin/v2/templates" prefetch={false}>Manage course templates</Link>
    {(batches.status === 'ready' && templates.status === 'ready') || previewWorkspace
      ? <>
        <BatchDraftEditor key={identity.id} ownerId={identity.id} drafts={batches.drafts} templates={templates.templates} setupPending={batches.status !== 'ready' || templates.status !== 'ready'} />
        {isV2StudentScheduleEnabled() && <section className={styles.card}><h2>Batch students</h2>
          <ul className={styles.list}>{batches.drafts.map((batch) => <li key={batch.id}><Link href={`/admin/v2/batches/${batch.id}/students`} prefetch={false}>{batch.title} — Manage students</Link> · <Link href={`/admin/v2/batches/${batch.id}/live`} prefetch={false}>Live registrations and class completion</Link></li>)}</ul>
        </section>}
        {publications.status === 'ready' && <PublicationScopePanel ownerId={identity.id} />}
        {publications.status === 'ready' ? <PublicationPanel key={identity.id} ownerId={identity.id} drafts={batches.drafts} publications={publications.publications} />
          : <div className="admin-card" role="alert">Publishing and publication history will become available after staging setup is complete.</div>}
      </>
      : <div className="admin-card" role="alert">
        <p>Batch drafts could not be loaded. Check staging setup and Admin access before retrying.</p>
        <Link href="/admin/v2/batches" prefetch={false}>Retry loading drafts</Link>
      </div>}
  </div>;
}
