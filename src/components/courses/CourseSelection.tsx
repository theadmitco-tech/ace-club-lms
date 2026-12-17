'use client';

import { useState } from 'react';
import Link from 'next/link';
import { courseMoney } from '@/lib/v2CoursePresentation';
import { bundleSaving, RECORDED_SUBJECTS, type RecordedSubject } from '@/lib/v2Portal';
import styles from './courseSelection.module.css';

type Programme = 'live' | 'recorded';
const IDENTITY: Record<RecordedSubject, string> = { quant_crash: 'quant', verbal_crash: 'verbal', di_crash: 'di' };
const money = (paise: number | null | undefined) => paise == null ? 'Price unavailable' : courseMoney(paise);

/**
 * The course page: Live Course or Recorded Courses. Recorded prices depend only on the number of new
 * subjects chosen now; subjects the student already has show as Purchased. Checkout re-checks price and
 * ownership on the server before any payment.
 */
export function CourseSelection({ livePaise, renewalPaise, tiers, owned, ownsLive, checkoutOpen, initialSubject }: {
  livePaise: number | null; renewalPaise: number | null; tiers: Record<1 | 2 | 3, number | null>; owned: RecordedSubject[]; ownsLive: boolean;
  checkoutOpen: boolean; initialSubject?: RecordedSubject;
}) {
  const available = RECORDED_SUBJECTS.filter(subject => !owned.includes(subject.code));
  const [programme, setProgramme] = useState<Programme | null>(initialSubject && !owned.includes(initialSubject) ? 'recorded' : null);
  const [subjects, setSubjects] = useState<RecordedSubject[]>(initialSubject && !owned.includes(initialSubject) ? [initialSubject] : []);
  const count = subjects.length as 0 | 1 | 2 | 3;
  const total = programme === 'live' ? livePaise : count ? tiers[count] : null;
  const ready = checkoutOpen && total != null && (programme === 'live' ? !ownsLive : count > 0);
  const href = programme === 'live' ? '/courses/v2/checkout?course=full_course'
    : `/courses/v2/checkout?${new URLSearchParams(subjects.map(code => ['course', IDENTITY[code]]))}`;
  const toggle = (code: RecordedSubject) => setSubjects(current => current.includes(code) ? current.filter(item => item !== code)
    : RECORDED_SUBJECTS.map(subject => subject.code).filter(item => item === code || current.includes(item)));

  return <>
    <fieldset className={styles.programmes}>
      <legend className={styles.visuallyHidden}>Programme</legend>
      <label className={styles.programme} data-disabled={ownsLive || undefined}>
        <input type="radio" name="programme" value="live" checked={programme === 'live'} disabled={ownsLive} onChange={() => setProgramme('live')} />
        <span className={styles.programmeHead}><strong>Live Course</strong>{ownsLive ? <span className={styles.purchased}>Purchased</span> : <span className={styles.tag}>8 weeks</span>}</span>
        <span className={styles.programmePrice}>{money(livePaise)}</span>
        <span className={styles.programmeLead}>Learn with expert instructors in a structured, 8-week programme.</span>
        <span className={styles.programmeDetail}>All three subjects included: Quant, Verbal and Data Insights. Access to class recordings.</span>
      </label>
      <label className={styles.programme} data-disabled={!available.length || undefined}>
        <input type="radio" name="programme" value="recorded" checked={programme === 'recorded'} disabled={!available.length} onChange={() => setProgramme('recorded')} />
        <span className={styles.programmeHead}><strong>Recorded Courses</strong>{!available.length ? <span className={styles.purchased}>Purchased</span> : <span className={styles.tag}>Self-paced</span>}</span>
        <span className={styles.programmePrice}><small>From</small> {money(tiers[1])}</span>
        <span className={styles.programmeLead}>Choose your subjects and learn at your own pace.</span>
        <span className={styles.programmeDetail}>Choose one, two or all three: Quant, Verbal and Data Insights.</span>
      </label>
    </fieldset>

    {programme === 'live' && <section className={styles.panel} aria-labelledby="live-heading">
      <h2 id="live-heading">What’s included</h2>
      <ul className={styles.subjects} aria-label="Live Course subjects">
        {RECORDED_SUBJECTS.map(subject => <li key={subject.code} className={styles.subject} data-included><span className={styles.tick} aria-hidden="true">✓</span><span>{subject.name}</span><span className={styles.subjectNote}>Included</span></li>)}
      </ul>
      <p className={styles.muted}>The Live Course is sold as the complete three-subject programme. Individual subjects are available as recordings.</p>
    </section>}

    {programme === 'recorded' && <section className={styles.panel} aria-labelledby="subjects-heading">
      <h2 id="subjects-heading">Choose your subjects</h2>
      <p className={styles.muted}>Select the subjects you want to prepare for.</p>
      <fieldset className={styles.subjectPicker}>
        <legend className={styles.visuallyHidden}>Subjects</legend>
        {RECORDED_SUBJECTS.map(subject => { const have = owned.includes(subject.code); return <label key={subject.code} className={styles.subject} data-owned={have || undefined}>
          <input type="checkbox" checked={have || subjects.includes(subject.code)} disabled={have} onChange={() => toggle(subject.code)} />
          {subject.name}{have && <span className={styles.purchased}>Purchased</span>}
        </label>; })}
      </fieldset>
      <table className={styles.tiers}>
        <caption className={styles.visuallyHidden}>Recorded course prices</caption>
        <thead><tr><th scope="col">Subjects selected</th><th scope="col">Total</th><th scope="col">Saving*</th></tr></thead>
        <tbody>{([1, 2, 3] as const).map(n => { const saving = bundleSaving(tiers[1], tiers[n], n); return <tr key={n} data-active={count === n || undefined}>
          <th scope="row">{n}</th><td>{money(tiers[n])}</td><td>{saving === null ? '—' : courseMoney(saving)}</td>
        </tr>; })}</tbody>
      </table>
      <p className={styles.footnote}>*Compared with buying each subject separately at {money(tiers[1])}.{owned.length > 0 && ' Subjects you already have don’t count towards a new bundle.'}</p>
    </section>}

    <section className={styles.summary} aria-labelledby="summary-heading">
      <h2 id="summary-heading" className={styles.visuallyHidden}>Summary</h2>
      <p className={styles.validity}>3 months of portal access.{renewalPaise != null && ` Extend your access for just ${courseMoney(renewalPaise)}/month after expiry.`}</p>
      <div className={styles.totalRow}>
        <p className={styles.total}>Total course fee: <strong>{total == null ? '—' : courseMoney(total)}</strong></p>
        {ready ? <Link className={styles.primary} href={href}>Proceed to checkout</Link>
          : <button type="button" className={styles.primary} disabled>Proceed to checkout</button>}
      </div>
      {!checkoutOpen && <p className={styles.muted}>Online purchase isn’t open yet.</p>}
      {checkoutOpen && programme === 'recorded' && !count && <p className={styles.muted}>Select at least one subject.</p>}
      {checkoutOpen && !programme && <p className={styles.muted}>Choose Live Course or Recorded Courses to continue.</p>}
    </section>
  </>;
}
