import Link from 'next/link';
import { isV2NewCheckoutOpen } from '@/lib/server/v2Checkout';
import { notFound, redirect } from 'next/navigation';
import { isV2Phase1PreviewEnabled } from '@/lib/server/v2Phase1Feature';
import { quoteV2Products } from '@/lib/server/v2Products';
import { getMyV2Portal, loadV2RenewalPrice } from '@/lib/server/v2Portal';
import type { V2ProductCode } from '@/lib/v2Products';
import { courseMoney } from '@/lib/v2CoursePresentation';
import { RECORDED_SUBJECTS, type RecordedSubject } from '@/lib/v2Portal';
import { CourseSelection } from '@/components/courses/CourseSelection';
import { BrandLogo } from '@/components/BrandLogo';
import header from '@/components/courses/catalogue.module.css';
import styles from '@/components/courses/courseSelection.module.css';

export const dynamic = 'force-dynamic';

const FAQS = [
  { q: 'Can I purchase additional subjects later?', a: 'Yes. Pricing is based on the number of new subjects you purchase together. Previously purchased subjects do not count towards a new bundle.' },
  { q: 'Does buying another subject extend my portal validity?', a: 'Yes. A new course purchase renews your portal access for three months, including all previously purchased subjects.' },
  { q: 'Can I enrol in a single live subject?', a: 'No. The live programme covers all three GMAT subjects. Individual subjects are available as recordings.' },
];
const quote = async (codes: V2ProductCode[]) => { try { return (await quoteV2Products(codes)).amount_paise; } catch { return null; } };

/** Choose your GMAT programme: the Live Course or one to three recorded subjects. */
export default async function CourseSelectionPage({ searchParams }: { searchParams: Promise<{ course?: string | string[]; add?: string | string[] }> }) {
  if (!isV2Phase1PreviewEnabled()) notFound();
  const params = await searchParams;
  // Older links that carry a selection keep opening the course detail page.
  if (params.course !== undefined) {
    const query = new URLSearchParams();
    for (const value of Array.isArray(params.course) ? params.course : [params.course]) query.append('course', value);
    redirect(`/courses/v2/review?${query}`);
  }
  const [livePaise, one, two, three, renewalPaise, portal] = await Promise.all([
    quote(['full_batch']), quote(['quant_crash']), quote(['quant_crash', 'verbal_crash']), quote(['quant_crash', 'verbal_crash', 'di_crash']),
    loadV2RenewalPrice(), getMyV2Portal(),
  ]);
  const owned = (portal?.owned ?? []).filter((code): code is RecordedSubject => RECORDED_SUBJECTS.some(subject => subject.code === code));
  const addable: Record<string, RecordedSubject> = { quant: 'quant_crash', verbal: 'verbal_crash', di: 'di_crash' };
  const initialSubject = typeof params.add === 'string' ? addable[params.add] : undefined;

  return <div className={header.page}>
    <header className={header.header}>
      <Link href="/" className={header.brand} aria-label="Ace Club home"><BrandLogo variant="light" className={header.logo} /></Link>
      <nav aria-label="Course navigation"><Link href="/dashboard" prefetch={false}>My learning</Link><Link href="/account/access" prefetch={false}>My access</Link></nav>
    </header>
    <main className={styles.main}>
      <div className={styles.intro}>
        <h1>Choose your GMAT programme</h1>
        <p>Prepare for the GMAT in a way that works best for you.</p>
      </div>
      {portal?.renewal && <p className={styles.notice} role="status">Your portal access has ended. <Link href="/courses/v2/checkout?renew=1">Renew for {courseMoney(portal.renewal.amountPaise)}/month</Link> to reopen everything you’ve bought, or buy a new subject below.</p>}
      <CourseSelection livePaise={livePaise} renewalPaise={renewalPaise} tiers={{ 1: one, 2: two, 3: three }} owned={owned}
        ownsLive={portal?.owned.includes('full_batch') ?? false} checkoutOpen={isV2NewCheckoutOpen()} initialSubject={initialSubject} />
      <section className={styles.faqs} aria-labelledby="faq-heading">
        <h2 id="faq-heading">FAQs</h2>
        {FAQS.map(item => <details key={item.q}><summary>{item.q}</summary><p>{item.a}</p></details>)}
      </section>
    </main>
  </div>;
}
