'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { mockAnalytics, type MockLog, type MockLogInput } from '@/lib/mockLogs';
import { deleteMockLogAction, saveMockLogAction } from '@/app/mocks/actions';
import { MockAnalyticsView } from './MockAnalyticsView';
import { MockHistory } from './MockHistory';
import { MockLogDialog } from './MockLogDialog';
import styles from './mocks.module.css';

/** The student Mocks page: log a test, see full-mock and sectional progress, and manage past entries. */
export function StudentMocks({ logs }: { logs: MockLog[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<MockLog | null | undefined>(undefined);
  const [message, setMessage] = useState('');

  async function save(id: string | null, input: MockLogInput) {
    const result = await saveMockLogAction(id, input).catch(() => ({ status: 'error' as const, message: 'The test couldn’t be saved. Check your connection and try again.' }));
    if (result.status !== 'saved') return result.message;
    setMessage(id ? 'Test updated.' : 'Test logged.'); router.refresh();
    return null;
  }
  async function remove(log: MockLog) {
    const ok = await deleteMockLogAction(log.id).catch(() => false);
    if (ok) { setMessage('Test deleted.'); router.refresh(); }
    return ok;
  }

  return <>
    <header className={styles.pageHead}>
      <div><h1>Mocks</h1><p>Log the mocks and sectional tests you take on other platforms to track your accuracy and scores.</p></div>
      <button type="button" className={styles.logButton} onClick={() => setEditing(null)}><span aria-hidden="true">+</span>Log mock</button>
    </header>
    <p className={styles.srOnly} role="status" aria-live="polite">{message}</p>
    {!logs.length && <section className={styles.welcome}>
      <h2>Start your mock log</h2>
      <p>After each full mock or sectional, log it here. It takes under a minute: the questions and how many you got right. Scores and percentiles are optional.</p>
      <button type="button" className={styles.logButton} onClick={() => setEditing(null)}><span aria-hidden="true">+</span>Log your first mock</button>
    </section>}
    {logs.length > 0 && <MockAnalyticsView analytics={mockAnalytics(logs)} />}
    {logs.length > 0 && <MockHistory logs={logs} onEdit={setEditing} onDelete={remove} />}
    {editing !== undefined && <MockLogDialog key={editing?.id ?? 'new'} log={editing} onClose={() => setEditing(undefined)} onSave={save} />}
  </>;
}
