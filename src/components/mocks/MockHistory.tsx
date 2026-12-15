'use client';
import { Fragment, useState } from 'react';
import { aggregateAccuracy, filterMockLogs, formatPercent, MOCK_SECTION_LABELS, MOCK_SECTIONS, type MockLog, type MockLogFilter } from '@/lib/mockLogs';
import styles from './mocks.module.css';

const longDate = (date: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** Every logged test, newest first, with filters. Full mocks expand to show each section; notes show when present. */
export function MockHistory({ logs, onEdit, onDelete, title = 'Test history' }: {
  logs: MockLog[]; onEdit?: (log: MockLog) => void; onDelete?: (log: MockLog) => Promise<boolean>; title?: string;
}) {
  const [filter, setFilter] = useState<MockLogFilter>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const providers = [...new Set(logs.map(log => log.provider))].toSorted();
  const rows = filterMockLogs(logs, filter).toReversed();
  const set = (patch: MockLogFilter) => setFilter(current => ({ ...current, ...patch }));
  const filtered = Object.values(filter).some(Boolean);
  const actions = !!(onEdit || onDelete);

  async function remove(log: MockLog) {
    if (!onDelete) return;
    setBusy(true); setProblem('');
    const ok = await onDelete(log);
    setBusy(false); setConfirming(null);
    if (!ok) setProblem('The test couldn’t be deleted. Try again.');
  }

  return <section className={styles.panel} aria-labelledby="mock-history">
    <div className={styles.panelHead}><h2 id="mock-history">{title}</h2><p>{logs.length} {logs.length === 1 ? 'test' : 'tests'} logged.</p></div>
    {logs.length > 0 && <div className={styles.filters} role="group" aria-label="Filter tests">
      <label><span>Type</span><select aria-label="Type" value={filter.testType ?? ''} onChange={e => set({ testType: e.target.value as MockLogFilter['testType'] })}>
        <option value="">All types</option><option value="full">Full mocks</option><option value="sectional">Sectionals</option></select></label>
      <label><span>Provider</span><select aria-label="Provider" value={filter.provider ?? ''} onChange={e => set({ provider: e.target.value })}>
        <option value="">All providers</option>{providers.map(p => <option key={p}>{p}</option>)}</select></label>
      <label><span>Section</span><select aria-label="Section" value={filter.section ?? ''} onChange={e => set({ section: e.target.value as MockLogFilter['section'] })}>
        <option value="">All sections</option>{MOCK_SECTIONS.map(s => <option key={s} value={s}>{MOCK_SECTION_LABELS[s]}</option>)}</select></label>
      <label><span>From</span><input aria-label="From" type="date" value={filter.from ?? ''} max={filter.to || undefined} onChange={e => set({ from: e.target.value })} /></label>
      <label><span>To</span><input aria-label="To" type="date" value={filter.to ?? ''} min={filter.from || undefined} onChange={e => set({ to: e.target.value })} /></label>
      {filtered && <button type="button" className={styles.textButton} onClick={() => setFilter({})}>Clear filters</button>}
    </div>}
    {problem && <p className={styles.inlineError} role="alert">{problem}</p>}
    {!logs.length ? <p className={styles.panelEmpty}>Nothing logged yet.</p> : !rows.length ? <p className={styles.panelEmpty}>No tests match these filters.</p> :
      <div className={styles.tableWrap}><table className={styles.history}>
        <thead><tr><th>Date</th><th>Provider</th><th>Test</th><th>Type</th><th>Section</th><th className={styles.num}>Score</th><th className={styles.num}>Accuracy</th><th><span className={styles.srOnly}>{actions ? 'Actions' : 'Details'}</span></th></tr></thead>
        <tbody>{rows.map(log => {
          const isFull = log.testType === 'full', open = expanded === log.id, only = log.sections.length === 1 ? log.sections[0] : null;
          const score = isFull && log.sections.length === 3 ? log.overallScore : only?.sectionScore ?? null;
          return <Fragment key={log.id}>
            <tr data-open={open || undefined}>
              <td data-label="Date">{longDate(log.testDate)}</td>
              <td data-label="Provider">{log.provider}</td>
              <td data-label="Test">{log.testName || <span className={styles.dim}>—</span>}</td>
              <td data-label="Type"><span className={styles.typeTag} data-type={log.testType}>{isFull ? 'Full mock' : 'Sectional'}</span></td>
              <td data-label="Section">{only ? MOCK_SECTION_LABELS[only.section] : 'All'}</td>
              <td data-label="Score" className={styles.num}>{score ?? <span className={styles.dim}>—</span>}</td>
              <td data-label="Accuracy" className={styles.num}>{formatPercent(aggregateAccuracy(log.sections))}</td>
              {actions && <td className={styles.rowTools}>
                {(isFull || log.notes) && <button type="button" className={styles.textButton} aria-expanded={open} onClick={() => setExpanded(open ? null : log.id)}>{open ? 'Hide' : 'Details'}</button>}
                {onEdit && <button type="button" className={styles.textButton} onClick={() => onEdit(log)}>Edit</button>}
                {onDelete && <button type="button" className={styles.textButton} data-danger onClick={() => setConfirming(log.id)} aria-label={`Delete ${log.testName || log.provider} from ${longDate(log.testDate)}`}>Delete</button>}
              </td>}
              {!actions && <td className={styles.rowTools}>{(isFull || log.notes) && <button type="button" className={styles.textButton} aria-expanded={open} onClick={() => setExpanded(open ? null : log.id)}>{open ? 'Hide' : 'Details'}</button>}</td>}
            </tr>
            {confirming === log.id && <tr className={styles.confirmRow}><td colSpan={8}>
              <span>Delete this test? This can’t be undone.</span>
              <button type="button" className={styles.danger} disabled={busy} onClick={() => remove(log)}>{busy ? 'Deleting…' : 'Delete test'}</button>
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => setConfirming(null)}>Keep</button>
            </td></tr>}
            {open && <tr className={styles.detailRow}><td colSpan={8}>
              <div className={styles.tableWrap}><table className={styles.sectionTable}>
                <thead><tr><th>Section</th><th className={styles.num}>Correct</th><th className={styles.num}>Accuracy</th><th className={styles.num}>Unanswered</th><th className={styles.num}>Score</th><th className={styles.num}>Percentile</th></tr></thead>
                <tbody>{log.sections.map(s => <tr key={s.section}><th>{MOCK_SECTION_LABELS[s.section]}</th><td className={styles.num}>{s.correctAnswers} / {s.totalQuestions}</td><td className={styles.num}>{formatPercent(s.accuracy)}</td>
                  <td className={styles.num}>{s.unansweredQuestions ?? '—'}</td><td className={styles.num}>{s.sectionScore ?? '—'}</td><td className={styles.num}>{s.percentile === null ? '—' : `${s.percentile}`}</td></tr>)}</tbody>
              </table></div>
              {isFull && log.overallPercentile !== null && <p className={styles.detailNote}>Overall percentile: {log.overallPercentile}</p>}
              {log.notes && <p className={styles.detailNote}><strong>Notes</strong> {log.notes}</p>}
            </td></tr>}
          </Fragment>;
        })}</tbody>
      </table></div>}
  </section>;
}
