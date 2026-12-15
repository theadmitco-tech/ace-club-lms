'use client';
import { useState } from 'react';
import { AdminDraftLink as Link } from '@/components/AdminDraftNavigation';
import { filterMockLogs, formatPercent, MOCK_SECTION_LABELS, MOCK_SECTIONS, mockBatchOverview, mockLogsCsv, mockStudentSummary,
  type MockLog, type MockLogFilter, type MockSection } from '@/lib/mockLogs';
import type { AdminMockStudent } from '@/lib/server/mockLogs';
import styles from './mockPerformance.module.css';

type SortKey = 'name' | 'score' | 'accuracy' | 'tests' | 'last';
const NO_BATCH = 'none';
const shortDate = (date: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** Admin overview: batch figures, one row per student, filters, sorting and CSV export of the filtered records. */
export function AdminMockOverview({ students, logs, batchNames }: { students: AdminMockStudent[]; logs: MockLog[]; batchNames: Record<string, string> }) {
  const [query, setQuery] = useState('');
  const [batch, setBatch] = useState('');
  const [filter, setFilter] = useState<MockLogFilter>({});
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'last', desc: true });
  const set = (patch: MockLogFilter) => setFilter(current => ({ ...current, ...patch }));

  const batchIds = [...new Set(students.flatMap(s => s.batchIds))].toSorted((a, b) => (batchNames[a] ?? '').localeCompare(batchNames[b] ?? ''));
  const batchLabel = (s: AdminMockStudent) => s.batchIds.map(id => batchNames[id] ?? 'Batch').join(', ') || 'No batch';
  const providers = [...new Set(logs.map(log => log.provider))].toSorted();
  const filtered = filterMockLogs(logs, filter);
  const byStudent = new Map<string, MockLog[]>();
  for (const log of filtered) byStudent.set(log.userId, [...(byStudent.get(log.userId) ?? []), log]);

  const inBatch = students.filter(s => !batch || (batch === NO_BATCH ? !s.batchIds.length : s.batchIds.includes(batch)));
  const needle = query.trim().toLowerCase();
  const rows = inBatch.filter(s => !needle || s.name.toLowerCase().includes(needle) || s.email.toLowerCase().includes(needle))
    .map(s => ({ student: s, summary: mockStudentSummary(byStudent.get(s.id) ?? []) }));
  const value = (row: (typeof rows)[number]): number | string | null => ({ name: row.student.name.toLowerCase(), score: row.summary.latestScore, accuracy: row.summary.overallAccuracy,
    tests: row.summary.testCount, last: row.summary.lastTestDate })[sort.key];
  const sorted = rows.toSorted((a, b) => {
    const x = value(a), y = value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1);
  });
  const overview = mockBatchOverview(inBatch.map(s => ({ logs: byStudent.get(s.id) ?? [] })));
  const activeFilters = !!(query || batch || Object.values(filter).some(Boolean));

  function exportCsv() {
    const csv = mockLogsCsv(sorted.flatMap(({ student }) => (byStudent.get(student.id) ?? []).map(log => ({ student: student.name, email: student.email, batch: batchLabel(student), log }))));
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: `mock-logs-${new Date().toISOString().slice(0, 10)}.csv` });
    link.click(); URL.revokeObjectURL(url);
  }
  const header = (key: SortKey, label: string, numeric = false, groupStart = false) => <th className={numeric ? styles.num : undefined} data-group-start={groupStart || undefined} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
    <button type="button" className={styles.sort} onClick={() => setSort(current => ({ key, desc: current.key === key ? !current.desc : key !== 'name' }))}>
      {label}<span aria-hidden="true">{sort.key === key ? (sort.desc ? '↓' : '↑') : ''}</span></button></th>;
  const exportable = sorted.reduce((n, row) => n + (byStudent.get(row.student.id)?.length ?? 0), 0);

  return <div className={styles.workspace}>
    <header className={styles.header}>
      <div><h1 className="admin-page-title">Mock Performance</h1><p className={styles.subtitle}>External mocks and sectionals that students log. Read-only.</p></div>
      <button type="button" className={styles.export} onClick={exportCsv} disabled={!exportable}>Export CSV{exportable ? ` · ${exportable}` : ''}</button>
    </header>

    <section className={styles.filters} aria-label="Filters">
      <label className={styles.search}><span className={styles.srOnly}>Search students</span>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name or email" /></label>
      <label><span>Batch</span><select aria-label="Batch" value={batch} onChange={e => setBatch(e.target.value)}><option value="">All students</option>
        {batchIds.map(id => <option key={id} value={id}>{batchNames[id] ?? 'Unnamed batch'}</option>)}<option value={NO_BATCH}>No live batch</option></select></label>
      <label><span>Provider</span><select aria-label="Provider" value={filter.provider ?? ''} onChange={e => set({ provider: e.target.value })}><option value="">All providers</option>{providers.map(p => <option key={p}>{p}</option>)}</select></label>
      <label><span>Type</span><select aria-label="Type" value={filter.testType ?? ''} onChange={e => set({ testType: e.target.value as MockLogFilter['testType'] })}><option value="">All types</option><option value="full">Full mocks</option><option value="sectional">Sectionals</option></select></label>
      <label><span>Section</span><select aria-label="Section" value={filter.section ?? ''} onChange={e => set({ section: e.target.value as MockLogFilter['section'] })}><option value="">All sections</option>{MOCK_SECTIONS.map(s => <option key={s} value={s}>{MOCK_SECTION_LABELS[s]}</option>)}</select></label>
      <label><span>From</span><input aria-label="From" type="date" value={filter.from ?? ''} onChange={e => set({ from: e.target.value })} /></label>
      <label><span>To</span><input aria-label="To" type="date" value={filter.to ?? ''} onChange={e => set({ to: e.target.value })} /></label>
      {activeFilters && <button type="button" className={styles.clear} onClick={() => { setQuery(''); setBatch(''); setFilter({}); }}>Clear</button>}
    </section>

    <section className={styles.overview} aria-label={batch ? `Overview: ${batch === NO_BATCH ? 'No live batch' : batchNames[batch] ?? 'Batch'}` : 'Overview: all students'}>
      {([['Full mocks', overview.fullMocks], ['Sectionals', overview.sectionals], ['Avg latest score', overview.averageLatestScore === null ? '—' : Math.round(overview.averageLatestScore)],
        ...MOCK_SECTIONS.map(s => [`Avg ${MOCK_SECTION_LABELS[s]} accuracy`, formatPercent(overview.averageAccuracy[s])]),
        ['Not logged yet', `${overview.notLogged} of ${overview.students}`]] as [string, string | number][]).map(([label, v]) =>
        <div key={label} className={styles.metric}><span>{label}</span><strong>{v}</strong></div>)}
    </section>
    <p className={styles.footnote}>Batch accuracy averages each student’s own accuracy, so students who log more tests don’t outweigh the rest.</p>

    {!sorted.length ? <p className={styles.empty}>{students.length ? 'No students match these filters.' : 'No active students yet.'}</p> :
      <div className={styles.tableWrap}><table className={styles.table}>
        <thead>
          <tr className={styles.groupRow}><th colSpan={3} /><th colSpan={3} scope="colgroup">Sectionals taken</th><th colSpan={2} scope="colgroup">GMAT score</th><th colSpan={4} scope="colgroup">Accuracy</th><th colSpan={2} /></tr>
          <tr>
            {header('name', 'Student')}<th>Batch</th><th className={styles.num}>Full mocks</th>
            {MOCK_SECTIONS.map(s => <th key={s} className={styles.num} data-group-start={s === 'quant' || undefined}>{MOCK_SECTION_LABELS[s]}</th>)}
            {header('score', 'Latest', true, true)}<th className={styles.num}>Highest</th>
            {MOCK_SECTIONS.map(s => <th key={`a-${s}`} className={styles.num} data-group-start={s === 'quant' || undefined}>{MOCK_SECTION_LABELS[s]}</th>)}
            {header('accuracy', 'Overall', true)}{header('tests', 'Tests', true, true)}{header('last', 'Last test')}
          </tr>
        </thead>
        <tbody>{sorted.map(({ student, summary }) => <tr key={student.id} data-empty={!summary.testCount || undefined}>
          <td><Link className={styles.rowLink} href={`/admin/v2/mocks/${student.id}`}><strong>{student.name}</strong><small>{student.email}</small></Link></td>
          <td className={styles.batch}>{batchLabel(student)}</td>
          <td className={styles.num}>{summary.fullCount}</td>
          {MOCK_SECTIONS.map(s => <td key={s} className={styles.num} data-group-start={s === 'quant' || undefined}>{summary.sectionalCounts[s as MockSection]}</td>)}
          <td className={styles.num} data-group-start>{summary.latestScore ?? '—'}</td><td className={styles.num}>{summary.highestScore ?? '—'}</td>
          {MOCK_SECTIONS.map(s => <td key={`a-${s}`} className={styles.num} data-group-start={s === 'quant' || undefined}>{formatPercent(summary.accuracy[s])}</td>)}
          <td className={styles.num}><strong>{formatPercent(summary.overallAccuracy)}</strong></td>
          <td className={styles.num} data-group-start>{summary.testCount}</td>
          <td className={styles.date}>{summary.lastTestDate ? shortDate(summary.lastTestDate) : <span className={styles.dim}>None yet</span>}</td>
        </tr>)}</tbody>
      </table></div>}
  </div>;
}
