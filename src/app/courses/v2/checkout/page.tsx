import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isV2CheckoutEnabled, isV2NewCheckoutOpen, loadV2Sales, loadV2CheckoutAccount, v2CheckoutMode } from '@/lib/server/v2Checkout';
import { quoteV2Products } from '@/lib/server/v2Products';
import { getMyV2Portal } from '@/lib/server/v2Portal';
import CheckoutForm, { type CheckoutOffer } from './CheckoutForm';
import { parseCourseSelection } from '@/lib/v2CoursePresentation';
import { isV2CourseSalesEnabled } from '@/lib/server/v2Phase1Feature';
import styles from '@/components/courses/courses.module.css';
export const dynamic = 'force-dynamic';
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ renew?: string; auth?: string; course?: string | string[] }> }) {
  if (!isV2CheckoutEnabled() || !isV2CourseSalesEnabled()) notFound();
  const params = await searchParams;
  const loaded = await Promise.all([loadV2Sales(), loadV2CheckoutAccount(), getMyV2Portal()]).catch(() => null);
  if (!loaded || !loaded[0]) return <main className={styles.main}><h1>Registration is temporarily unavailable</h1><p>The catalogue or account could not be verified. Please retry shortly.</p><Link href="/courses/v2">Return to courses</Link></main>;
  const [sales, account, portal] = loaded;
  const mode = v2CheckoutMode(), newCheckoutOpen = isV2NewCheckoutOpen();
  const selection = parseCourseSelection(params.course);
  let offer: CheckoutOffer | null = null;
  if (params.renew === '1') {
    if (portal?.renewal) offer = { kind: 'renewal', amountPaise: portal.renewal.amountPaise, months: portal.renewal.months };
  } else if (selection?.length) {
    const amountPaise = await quoteV2Products(selection).then(quote => quote.amount_paise, () => null);
    offer = { kind: 'course', products: selection, amountPaise, owned: selection.some(code => portal?.owned.includes(code)) };
  }
  // The Live Course is sold only with a seat in an upcoming live batch.
  const liveBatches = sales.batches.filter(batch => batch.entitlementProductCode === 'full_batch' && batch.events.some(event => Date.parse(event.endsAt) > sales.renderedAt));
  const renewalUnavailable = params.renew === '1' && !offer;
  return <main className={`${styles.page} ${styles.main}`}><Link href="/courses/v2">← Choose your GMAT programme</Link>
    <div className={styles.intro}><h1>{offer?.kind === 'renewal' ? 'Renew your portal access' : 'Checkout'}</h1><p>One account for your recordings, readings, worksheets and live classes.</p></div>
    {mode === 'test' && <div className={styles.notice}><strong>Test checkout</strong><p>This Preview uses simulated payments. No real money is charged.</p></div>}
    {!newCheckoutOpen && <div className={styles.notice} role="status"><strong>Registration is paused</strong><p>New registrations are temporarily closed. Payments already made are still confirmed; check your history below.</p></div>}
    {renewalUnavailable && account.email && <div className={styles.notice} role="status"><strong>Renewal isn’t needed right now</strong><p>Renewal opens after your portal access ends, for students who have bought a course. Your end date is in My access.</p></div>}
    <CheckoutForm offer={renewalUnavailable ? null : offer} liveBatches={liveBatches} availability={sales.availability} email={account.email} checkouts={account.checkouts} renderedAt={sales.renderedAt}
      signInFailed={params.auth === 'failed'} mode={mode ?? 'test'} newCheckoutOpen={newCheckoutOpen} />
  </main>;
}
