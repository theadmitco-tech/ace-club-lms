import { copyFile, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const sources = [
  'src/lib/v2Environment.ts',
  'src/lib/v2BatchCurriculum.ts',
  'src/app/admin/v2/content/course/[batchId]/page.tsx',
  'src/app/admin/v2/content/course/[batchId]/CourseDraftReview.tsx',
  'src/lib/server/v2Phase1Feature.ts',
  'src/app/admin/v2/layout.tsx',
  'src/app/admin/v2/WorkspaceNavigation.tsx',
  'src/app/admin/v2/workspace.module.css',
  'src/app/admin/v2/page.tsx',
  'src/app/admin/v2/templates/ReadingPreview.tsx',
  'src/components/student/NotionReader.tsx',
  'src/components/student/V2CourseSessionView.tsx',
  'src/components/student/V2LearningWorkspace.tsx',
  'src/components/student/V2LearningLibrary.tsx',
  'src/components/student/V2RecordingPlayer.tsx',
  'src/components/student/v2Learning.module.css',
  'src/components/student/myLearning.module.css',
  'src/components/student/studentHeader.module.css',
  'src/lib/v2Learning.ts',
  'src/lib/v2StudentDelivery.ts',
  'src/components/student/v2CourseSession.module.css',
  'src/lib/v2SessionPresentation.ts',
  'src/lib/v2ContentAssets.ts',
  'src/lib/v2ContentPublishing.ts',
  'src/lib/v2CourseReadmes.ts',
  'src/lib/youtube.ts',
  'src/lib/v2ReadingPreview.ts', 'src/lib/v2ClassFeedback.ts',
  'src/lib/v2ReadingEmbed.ts',
  'src/app/session/[id]/material/[materialId]/material.css',
  'src/app/schedule/v2/page.tsx',
  'src/app/dashboard/dashboard.css',
  'src/components/student/StudentHeader.tsx',
  'src/components/student/StudentCourseNav.tsx',
  'src/lib/calendarLink.ts',
  'src/components/student/FeedbackTip.tsx',
  'src/components/student/studentPreview.module.css',
  'src/components/student/SignOutButton.tsx',
  'src/lib/v2Enrollments.ts',
  'src/app/admin/v2/batches/[batchId]/students/page.tsx',
  'src/app/admin/v2/batches/[batchId]/students/EnrollmentEditor.tsx',
  'src/app/admin/v2/batches/[batchId]/students/SeatLimitField.tsx',
  'src/app/admin/v2/batches/[batchId]/students/actions.ts',
  'src/app/admin/v2/batches/[batchId]/batchPage.module.css',
  'src/app/admin/AdminShell.tsx',
  'src/app/admin/admin.css',
  'src/app/admin/workflow.css',
  'src/app/admin/v2/batches/BatchWorkspace.tsx',
  'src/app/admin/v2/batches/NewLiveBatch.tsx',
  'src/app/admin/v2/batches/BatchSetupSteps.tsx',
  'src/app/admin/v2/batches/TimeSelect.tsx',
  'src/app/admin/v2/batches/timeSelect.module.css',
  'src/app/admin/v2/batches/batchWorkspace.module.css',
  'src/components/AdminDraftNavigation.tsx',
  'src/components/DraftRecovery.tsx',
  'src/components/DraftRecovery.module.css',
  'src/components/student/WorksheetLog.tsx',
  'src/lib/studentPractice.ts',
  'src/lib/worksheetRecovery.ts',
  'src/lib/draftRecovery.ts',
  'src/lib/v2WorkspaceRecovery.ts',
  'src/lib/v2LiveBatchSetup.ts',
  'src/components/BrandLogo.tsx',
  'src/app/admin/v2/templates/page.tsx',
  'src/app/admin/v2/templates/TemplateEditor.tsx',
  'src/app/admin/v2/templates/CourseSessions.tsx',
  'src/app/admin/v2/templates/courseSessions.module.css',
  'src/app/admin/v2/templates/actions.ts',
  'src/app/admin/v2/templates/templates.module.css',
  'src/app/admin/v2/batches/page.tsx',
  'src/app/admin/v2/batches/BatchDraftEditor.tsx',
  'src/app/admin/v2/batches/BatchDatePicker.tsx',
  'src/app/admin/v2/batches/batchCalendar.module.css',
  'src/app/admin/v2/batches/PublicationPanel.tsx',
  'src/app/admin/v2/batches/PublicationScopePanel.tsx',
  'src/app/admin/v2/batches/scopeActions.ts',
  'src/lib/v2PublicationScopes.ts',
  'src/app/admin/v2/batches/actions.ts',
  'src/app/admin/v2/batches/[batchId]/meeting/page.tsx',
  'src/app/admin/v2/batches/[batchId]/meeting/MeetingDraftEditor.tsx',
  'src/app/admin/v2/batches/[batchId]/meeting/actions.ts',
  'src/lib/v2Products.ts',
  'src/lib/v2Templates.ts',
  'src/lib/v2Batches.ts',
  'src/lib/v2CurriculumLinks.ts',
  'src/lib/v2Meetings.ts',
  'src/lib/v2Publications.ts',
  'public/5.svg',
  'public/6.svg',
];

// Copy actual screens into a disposable app. Replace only auth/DAL dependencies.
// No fixture route or test identity is added to the deployable application.
export async function createFixtureApp(backendPort, workflow = false) {
  const root = await mkdtemp(path.join(tmpdir(), 'ace-v2-browser-'));
  const put = async (file, content) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  };
  for (const file of sources) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await copyFile(path.join(repo, file), path.join(root, file));
  }
  await symlink(path.join(repo, 'node_modules'), path.join(root, 'node_modules'));
  await put('package.json', JSON.stringify({ private: true, dependencies: {
    next: '16.2.4', react: '19.2.4', 'react-dom': '19.2.4',
  } }));
  await put('tsconfig.json', await readFile(path.join(repo, 'tsconfig.json'), 'utf8'));
  await put('next.config.mjs', 'export default { devIndicators: false };');
  const css = await readFile(path.join(repo, 'src/app/globals.css'), 'utf8');
  await put('src/app/globals.css', css.replace(/^@import url\(.*\);\r?\n/gm, ''));
  await put('src/app/layout.tsx', `
import './globals.css';
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}`);
  await put('src/app/admin/layout.tsx', `
import Shell from './AdminShell';
export const dynamic = 'force-dynamic';
export default function Layout({ children }: { children: React.ReactNode }) {
  return <Shell workflowEnabled={${workflow}} showCoursePublishing>{children}</Shell>;
}`);
  await put('src/app/admin/page.tsx', `export default function Page() {
  return <h1 className="admin-page-title">Synthetic Admin dashboard</h1>;
}`);
  await put('src/app/login/page.tsx', `export default function Page() {
  return <h1>Synthetic sign-out destination</h1>;
}`);
  await put('src/app/reading-fixture/page.tsx', `
import { NotionReader } from '@/components/student/NotionReader';
import '@/app/session/[id]/material/[materialId]/material.css';
export default function Page() { return <main className="material-content"><NotionReader pageId="123456781234123412341234567890ab" title="Student reading" /></main>; }
`);
  for (const mode of ['student','admin-preview']) await put(`src/app/reading-v2-${mode}-fixture/page.tsx`, `
import { NotionReader } from '@/components/student/NotionReader';
import '@/app/session/[id]/material/[materialId]/material.css';
export default function Page() { return <main className="material-content"><NotionReader allowSourceEmbedFallback pageId="123456781234123412341234567890ab"
 sourceUrl="https://example.notion.site/ebd//123456781234123412341234567890ab" title="Exact embedded reading title" mode="${mode}"
 endpoint="${mode === 'student' ? '/api/v2/course-reading?batchId=synthetic-batch' : '/api/admin/v2/reading-preview'}" /></main>; }
`);
  await put('src/lib/AuthContext.tsx', `'use client';
import { clearDraftRecovery } from '@/lib/draftRecovery';
const user = { id: 'synthetic-admin', role: 'admin', full_name: 'Synthetic Admin', email: 'admin@example.test' };
export function useAuth() {
  return { user, isLoading: false, addToast: (_type: string, _message: string) => {}, logout: async () => { clearDraftRecovery(window.sessionStorage); window.location.href = '/login'; } };
}`);
  await put('src/lib/server/portalAuthorization.ts', `
import { call } from './fixture';
export async function requirePortalRole(role: string) { return call('fixtureIdentity', role); }
`);
  await put('src/lib/server/v2TemplateFeature.ts', `
export function isV2TemplateAuthoringEnabled() { return true; }
`);
  await put('src/lib/server/v2BatchFeature.ts', `
export function isV2BatchAuthoringEnabled() { return true; }
`);
  await put('src/lib/server/v2ContentPublishing.ts', 'export function isV2ContentPublishingEnabled() { return '+workflow+'; } export async function readContentWorkspace():Promise<import("@/lib/v2ContentPublishing").ContentWorkspace|null>{return null;}');
  await put('src/lib/server/v2LearningFeature.ts', 'export function isV2LearningEnabled() { return false; }');
  await put('src/lib/server/v2Learning.ts', 'export async function getMyV2LearningState(_batchId: string) { return null; }');
  await put('src/lib/server/v2StudentScheduleFeature.ts', 'export function isV2StudentScheduleEnabled() { return true; }');
  await put('src/lib/server/studentProfile.ts', "export async function getMyDisplayName() { return 'Synthetic Student'; }\nexport function requestTime() { return Date.now(); }");
  await put('src/lib/server/v2Products.ts', "import type { V2ProductAccess } from '@/lib/v2Products';\nexport async function getMyV2Access(): Promise<V2ProductAccess[]> { return []; }");
  await put('src/lib/server/fixture.ts', `
import 'server-only';
// This module exists only inside the disposable browser fixture.
export async function call(method: string, ...args: unknown[]) {
  const response = await fetch('http://127.0.0.1:${backendPort}/' + method, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args), cache: 'no-store',
  });
  if (!response.ok) throw new Error('Synthetic transport interruption');
  return response.json();
}`);
  const returnTypes = {
    listV2TemplateDrafts: "Promise<{ status: 'ready'; templates: import('@/lib/v2Templates').V2TemplateDraft[] } | { status: 'unavailable'; templates: [] }>",
    listV2BatchPublications: "Promise<{ status: 'ready'; publications: import('@/lib/v2Publications').V2Publication[] } | { status: 'unavailable'; publications: [] }>",
    listV2BatchDrafts: "Promise<{ status: 'ready'; drafts: import('@/lib/v2Batches').V2BatchDraft[] } | { status: 'unavailable'; drafts: [] }>",
    getMyV2BatchSchedules: "Promise<{ status: 'ready'; schedules: import('@/lib/v2Publications').V2Publication[] } | { status: 'unavailable' }>",
    listV2EnrollmentOptions: "Promise<{ status: 'ready'; options: import('@/lib/v2Enrollments').V2EnrollmentOption[] } | { status: 'unavailable' }>",
    getV2BatchSeatLimit: "Promise<{ limit: number; taken: number } | null>",
    setV2BatchSeatLimit: "Promise<{ status: 'success'; value: { limit: number; taken: number } } | { status: 'error'; message: string }>",
    readV2LiveOperations: "Promise<{ registrations: import('@/lib/v2Enrollments').V2EnrollmentOption[]; classes: import('@/lib/v2StudentDelivery').V2LiveClassStatus[] } | null>",
    readV2MeetingDraft: "Promise<{ status: 'ready'; draft: import('@/lib/v2Meetings').V2MeetingDraft } | { status: 'unavailable' }>",
  };
  for (const [module, methods] of Object.entries({
    v2Enrollments: ['listV2EnrollmentOptions', 'setV2Enrollment'],
    v2StudentSchedules: ['getMyV2BatchSchedules'],
    v2Templates: ['listV2TemplateDrafts', 'saveV2TemplateDraft'],
    v2Batches: ['listV2BatchDrafts', 'previewV2BatchDraft', 'saveV2BatchDraft'],
    v2Publications: ['listV2BatchPublications', 'previewV2BatchPublication', 'saveV2BatchPublication'],
    v2PublicationScopes: ['previewPublicationScope', 'savePublicationScope'],
    v2Meetings: ['readV2MeetingDraft', 'saveV2MeetingDraft'],
    v2StudentDelivery: ['readV2LiveOperations', 'setV2LiveRegistration'],
    v2SeatLimits: ['getV2BatchSeatLimit', 'setV2BatchSeatLimit'],
  })) {
    await put(`src/lib/server/${module}.ts`, `import { call } from './fixture';\n`
      + methods.map((method) => `export async function ${method}(...args: unknown[])${returnTypes[method] ? ': ' + returnTypes[method] : ''} { return call('${method}', ...args); }`).join('\n'));
  }
  await put('src/app/practice/fixture/[materialId]/page.tsx', `
import { WorksheetLog } from '@/components/student/WorksheetLog';
import { call } from '@/lib/server/fixture';
export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ materialId: string }> }) {
  const { materialId } = await params;
  const identity = await call('fixtureIdentity', 'student');
  const worksheet = await call('fixtureWorksheet', materialId);
  return <main><h1>Synthetic worksheet</h1><WorksheetLog key={identity.id + materialId} ownerId={identity.id} worksheet={worksheet} /></main>;
}`);
  await put('src/app/api/fixture-log/route.ts', `
import { call } from '@/lib/server/fixture';
export async function POST(request: Request) {
  try { return Response.json(await call('fixtureSaveQuestion', await request.json())); }
  catch { return new Response('Synthetic interruption', { status: 503 }); }
}`);
  await put('src/utils/supabase/client.ts', `
export function createClient() {
  return { rpc: async (name: string, input: unknown) => {
    if (name !== 'update_student_question_log') throw new Error('Unexpected fixture RPC');
    const response = await fetch('/api/fixture-log', { method: 'POST', body: JSON.stringify(input) });
    if (!response.ok) throw new Error('Synthetic transport interruption');
    const body = await response.json();
    return body.status === 'error' ? { data: null, error: { message: body.message } } : body;
  } };
}`);
  await put('src/app/admin/v2/batches/archive-actions.ts', `'use server';
import {call} from '@/lib/server/fixture';
export async function readBatchArchives(){return call('fixtureBatchArchives');}
export async function archiveBatch(input:unknown){return call('fixtureArchiveBatch',input);}`);
  return root;
}
