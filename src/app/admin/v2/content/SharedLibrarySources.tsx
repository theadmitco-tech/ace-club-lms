import { createClient } from '@/utils/supabase/server';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

async function saveSource(form: FormData) {
  'use server';
  await requirePortalRole('admin');
  const section = form.get('section'), batch = form.get('batch');
  if (typeof section !== 'string' || !['quant', 'verbal', 'di'].includes(section) || typeof batch !== 'string') return;
  const { error } = await (await createClient()).rpc('set_v2_library_source', { p_section: section, p_batch: batch });
  if (error) redirect('/admin/v2/content?libraryError=1');
  revalidatePath('/schedule/v2', 'layout');
  revalidatePath('/admin/v2/content');
  redirect('/admin/v2/content');
}

export async function SharedLibrarySources({ courses, error }: { courses: { batchId: string; title: string }[]; error?: boolean }) {
  const result = await (await createClient()).from('v2_library_sources').select('section,batch_id');
  return <details className="admin-card"><summary>Shared library sources · all cohorts</summary>
    <p>Each subject has one published library for all enrolled students, across past, current and future batches. Live schedules and Meet links stay with each batch. Publish content changes in the selected library to update everyone.</p>
    {(error || result.error) && <p role="alert">Library settings could not be saved or loaded. A source must be a published library without live events.</p>}
    {!result.error && result.data?.length !== 3 && <p role="alert">Library setup is incomplete. Select the source for Quant, Verbal and DI before accepting manual enrollments.</p>}
    {(['quant', 'verbal', 'di'] as const).map(section => <form action={saveSource} key={section} style={{ display: 'flex', gap: 12, margin: 12, alignItems: 'center' }}>
      <input type="hidden" name="section" value={section} />
      <label>{section === 'di' ? 'DI' : section === 'quant' ? 'Quant' : 'Verbal'}<select className="form-input" name="batch" required defaultValue={result.data?.find(item => item.section === section)?.batch_id ?? ''}>
        <option value="">Choose the published source library</option>
        {courses.map(course => <option value={course.batchId} key={course.batchId}>{course.title}</option>)}
      </select></label>
      <button className="btn btn-primary">Use for all cohorts</button>
    </form>)}
  </details>;
}
