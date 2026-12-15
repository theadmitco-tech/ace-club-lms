import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { getMyDisplayName } from '@/lib/server/studentProfile';
import { defaultV2HelpContent, readV2HelpContent } from '@/lib/server/v2Help';
import { v2HelpPhoneHref } from '@/lib/v2Help';
import { StudentHeader } from '@/components/student/StudentHeader';
import styles from './help.module.css';
import '../dashboard/dashboard.css';

export const dynamic = 'force-dynamic';

/** Answers to common questions and how to reach the programme team, as Admin keeps them. */
export default async function HelpPage() {
  await requirePortalRole('student');
  const [studentName, record] = await Promise.all([getMyDisplayName(), readV2HelpContent()]);
  const { questions, email, phone } = record?.content ?? defaultV2HelpContent();
  return <div className="student-page"><StudentHeader studentName={studentName} /><main className="student-main"><div className={`student-container ${styles.page}`}>
    <header className={styles.intro}><h1>Help</h1><p>Quick answers, and how to reach the programme team.</p></header>
    {questions.length > 0 && <section aria-labelledby="questions-heading">
      <h2 id="questions-heading" className={styles.sectionTitle}>Common questions</h2>
      <div className={styles.questions}>{questions.map((item, index) => <details key={index}><summary>{item.question}</summary><p>{item.answer}</p></details>)}</div>
    </section>}
    <section className={styles.contact} aria-labelledby="contact-heading">
      <h2 id="contact-heading">Still stuck? Contact the programme team</h2>
      <p>Tell us your name, your course and what you were trying to do.</p>
      <ul>
        {email && <li><span>Email</span><strong>{email}</strong> <a href={`mailto:${email}`}>Write an email</a></li>}
        {phone && <li><span>Phone</span><strong>{phone}</strong> <a href={v2HelpPhoneHref(phone)}>Call</a></li>}
        {!email && !phone && <li><span>Contact</span><strong>Contact details for the programme team will appear here.</strong></li>}
      </ul>
    </section>
  </div></main></div>;
}
