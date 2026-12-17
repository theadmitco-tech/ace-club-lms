import Link from 'next/link';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { runReadingCheck } from '@/lib/server/readingCheck';
import type { NotionPageCheck } from '@/lib/server/notionPages';
import styles from './readings.module.css';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const LABEL: Record<NotionPageCheck, { badge: string; fix: string }> = {
  unpublished: { badge: 'Not published', fix: 'In Notion, open the page, choose Share → Publish, and turn on Publish to web.' },
  empty: { badge: 'Empty page', fix: 'The page is published but has no content. Add the reading in Notion or link the right page.' },
  unavailable: { badge: 'Couldn’t check', fix: 'Notion didn’t answer just now. Run the check again in a minute.' },
  readable: { badge: 'Opens for students', fix: '' },
};

/** Which Notion readings students can't open, and how to fix each one. */
export default async function ReadingCheckPage() {
  await requirePortalRole('admin');
  const check = await runReadingCheck();
  const problems = check.rows.filter(row => row.status !== 'readable');
  return <section className={styles.page}>
    <header className={styles.header}>
      <div><h1 className="admin-page-title">Reading check</h1>
        <p className={styles.lead}>Students read Notion pages on this site. A page has to be published to the web in Notion to appear.</p></div>
      <Link className={styles.refresh} href="/admin/v2/readings" prefetch={false}>Check again</Link>
    </header>
    <p className={styles.summary} role="status">{check.rows.length === 0 ? 'No Notion readings were found.'
      : problems.length === 0 ? `All ${check.rows.length} Notion readings open for students.`
        : `${problems.length} of ${check.rows.length} Notion readings need attention.`}</p>
    {check.sourcesFailed.length > 0 && <p className={styles.warning} role="alert">Couldn’t read: {check.sourcesFailed.join(', ')}. Readings from there aren’t included.</p>}
    {check.rows.length > 0 && <ul className={styles.list}>{check.rows.map(row => <li key={row.pageId} data-status={row.status}>
      <div className={styles.rowHead}>
        <h2>{row.uses[0].title}</h2>
        <span className={styles.badge} data-status={row.status}>{LABEL[row.status].badge}</span>
      </div>
      <ul className={styles.uses}>{row.uses.slice(0, 4).map(use => <li key={`${use.where}:${use.title}`}>{use.where}{use.title !== row.uses[0].title ? ` · ${use.title}` : ''}</li>)}
        {row.uses.length > 4 && <li>and {row.uses.length - 4} more places</li>}</ul>
      {LABEL[row.status].fix && <p className={styles.fix}>{LABEL[row.status].fix}</p>}
      {row.publicUrl && <a className={styles.open} href={row.publicUrl} target="_blank" rel="noreferrer">Open public page<span aria-hidden="true"> ↗</span></a>}
    </li>)}</ul>}
  </section>;
}
