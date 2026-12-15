import Link from 'next/link';
import { createClient } from '@/utils/supabase/server';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import styles from './librarySources.module.css';

const SECTIONS = [['quant', 'Quant'], ['verbal', 'Verbal'], ['di', 'DI']] as const;

async function saveSources(form: FormData) {
  'use server';
  await requirePortalRole('admin');
  const supabase = await createClient();
  for (const [section] of SECTIONS) {
    const batch = form.get(section), current = form.get(`${section}-current`);
    if (typeof batch !== 'string' || !batch || batch === current) continue;
    const { error } = await supabase.rpc('set_v2_library_source', { p_section: section, p_batch: batch });
    if (error) redirect('/admin/v2/content?libraryError=1');
  }
  revalidatePath('/schedule/v2', 'layout');
  revalidatePath('/admin/v2/content');
  redirect('/admin/v2/content');
}

/* A one-time setup: it stays out of the way once every subject has a source, unless an admin opens it from More tools. */
export async function SharedLibrarySources({ courses, error, open }: { courses: { batchId: string; title: string }[]; error?: boolean; open?: boolean }) {
  const result = await (await createClient()).from('v2_library_sources').select('section,batch_id');
  const complete = !result.error && result.data?.length === 3;
  if (complete && !error && !open) return null;
  const current = (section: string) => result.data?.find(item => item.section === section)?.batch_id ?? '';

  return <section className={styles.card} aria-labelledby="library-sources-heading">
    <div className={styles.head}>
      <div>
        <h2 id="library-sources-heading">Library sources</h2>
        <p>Choose the published course each subject’s students learn from. Live schedules and Meet links stay with each batch.</p>
      </div>
      {complete && <Link className={styles.close} href="/admin/v2/content">Close</Link>}
    </div>
    {(error || result.error) && <p className={styles.alert} role="alert">Library sources could not be saved or loaded. A source must be a published course with no live classes.</p>}
    {!result.error && !complete && <p className={styles.alert} role="alert">Choose a source for Quant, Verbal and DI before enrolling students.</p>}
    <form action={saveSources} className={styles.form}>
      <div className={styles.rows}>
        {SECTIONS.map(([section, label]) => <label key={section} className={styles.row}>
          <span>{label}</span>
          <input type="hidden" name={`${section}-current`} value={current(section)} />
          <select name={section} required defaultValue={current(section)}>
            <option value="">Choose a published course</option>
            {courses.map(course => <option value={course.batchId} key={course.batchId}>{course.title}</option>)}
          </select>
        </label>)}
      </div>
      <div className={styles.actions}><button className={styles.save}>Save sources</button></div>
    </form>
  </section>;
}
