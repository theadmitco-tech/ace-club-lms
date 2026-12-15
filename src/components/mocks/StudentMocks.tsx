'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { aggregateAccuracy, formatPercent, mockAnalytics, MOCK_SECTION_LABELS, type MockLog, type MockLogInput, type MockTestType } from '@/lib/mockLogs';
import { deleteMockLogAction, saveMockLogAction } from '@/app/mocks/actions';
import { MockAnalyticsView } from './MockAnalyticsView';
import { MockHistory } from './MockHistory';
import { MockLogDialog } from './MockLogDialog';
import styles from './mocks.module.css';

type Editing = { log: MockLog | null; type: MockTestType };

/** The student Mocks page: log a test, see full-mock and sectional progress, and manage past entries. */
export function StudentMocks({ logs }: { logs: MockLog[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const announce = (message: string) => { setToast(message); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(''), 4500); };

  async function save(id: string | null, input: MockLogInput) {
    const result = await saveMockLogAction(id, input).catch(() => ({ status: 'error' as const, message: 'The test couldn’t be saved. Check your connection and try again.' }));
    if (result.status !== 'saved') return result.message;
    const accuracy = aggregateAccuracy(input.sections.map(s => ({ ...s, accuracy: 0 })));
    const what = input.testType === 'full' ? 'Full mock' : `${MOCK_SECTION_LABELS[input.sections[0].section]} sectional`;
    announce(`${id ? 'Updated' : 'Logged'}: ${what} · ${formatPercent(accuracy)} accuracy`);
    router.refresh();
    return null;
  }
  async function remove(log: MockLog) {
    const ok = await deleteMockLogAction(log.id).catch(() => false);
    if (ok) { announce('Test deleted.'); router.refresh(); }
    return ok;
  }
  const open = (type: MockTestType) => setEditing({ log: null, type });

  return <>
    <header className={styles.pageHead}>
      <div><h1>Mocks</h1><p>Track the mocks and sectional tests you take on other platforms.</p></div>
      {logs.length > 0 && <div className={styles.headActions}>
        <button type="button" className={styles.logSecondary} onClick={() => open('sectional')}><span aria-hidden="true">+</span>Log sectional</button>
        <button type="button" className={styles.logButton} onClick={() => open('full')}><span aria-hidden="true">+</span>Log full mock</button>
      </div>}
    </header>

    {!logs.length ? <section className={styles.start} aria-labelledby="start-heading">
      <h2 id="start-heading">What did you take?</h2>
      <p>Log a test in under a minute: how many you got right in each section. We’ll work out your accuracy.</p>
      <div className={styles.startChoices}>
        <button type="button" onClick={() => open('full')}>
          <span className={styles.choiceIcon} aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></svg></span>
          <strong>Full mock</strong><small>Quant, Verbal and DI</small><span className={styles.choiceGo} aria-hidden="true">→</span>
        </button>
        <button type="button" onClick={() => open('sectional')}>
          <span className={styles.choiceIcon} aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 9h8" /></svg></span>
          <strong>Sectional</strong><small>One section</small><span className={styles.choiceGo} aria-hidden="true">→</span>
        </button>
      </div>
      <div className={styles.preview} aria-hidden="true">
        <span>Your progress will show here</span>
        <div className={styles.previewTiles}>{['Latest score', 'Quant accuracy', 'Verbal accuracy', 'DI accuracy'].map(label => <div key={label}><small>{label}</small><i /></div>)}</div>
        <svg viewBox="0 0 300 60" preserveAspectRatio="none"><polyline points="0,48 60,40 120,42 180,28 240,22 300,12" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" /></svg>
      </div>
    </section> : <>
      <MockAnalyticsView analytics={mockAnalytics(logs)} />
      <MockHistory logs={logs} onEdit={log => setEditing({ log, type: log.testType })} onDelete={remove} />
    </>}

    <div className={styles.toast} role="status" aria-live="polite" data-shown={toast ? true : undefined}>{toast}</div>
    {editing && <MockLogDialog key={editing.log?.id ?? `new-${editing.type}`} log={editing.log} initialType={editing.type} onClose={() => setEditing(null)} onSave={save} />}
  </>;
}
