'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { accuracyOf, aggregateAccuracy, formatPercent, MOCK_PROVIDERS, MOCK_SCORE_RANGE, MOCK_SECTION_LABELS, MOCK_SECTIONS, MOCK_STANDARD_QUESTIONS, validateMockLog,
  type MockLog, type MockLogInput, type MockSection, type MockTestType } from '@/lib/mockLogs';
import styles from './mocks.module.css';

type Row = { total: string; correct: string; unanswered: string; score: string; percentile: string };
const PROVIDER_KEY = 'ace-club:last-mock-provider';
const OTHER = 'Other';
const blank = (total = ''): Row => ({ total, correct: '', unanswered: '', score: '', percentile: '' });
const text = (value: number | null) => value === null ? '' : String(value);
const toNumber = (value: string) => value.trim() === '' ? null : Number(value);
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const localToday = () => isoDay(new Date());
const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return isoDay(d); };
const known = (name: string) => (MOCK_PROVIDERS as readonly string[]).includes(name);

function initialRows(log: MockLog | null) {
  const full = Object.fromEntries(MOCK_SECTIONS.map(s => [s, blank(String(MOCK_STANDARD_QUESTIONS[s]))])) as Record<MockSection, Row>;
  let single = blank(), section: MockSection | '' = '';
  for (const s of log?.sections ?? []) {
    const row = { total: String(s.totalQuestions), correct: String(s.correctAnswers), unanswered: text(s.unansweredQuestions), score: text(s.sectionScore), percentile: text(s.percentile) };
    if (log?.testType === 'full') full[s.section] = row; else { single = row; section = s.section; }
  }
  return { full, single, section };
}

/**
 * Logs or edits one test in a few taps: provider, date and section are chips, each section is one card with
 * its correct answers and question count, and accuracy is worked out as you type. Everything optional
 * (scores, percentiles, unanswered, notes) waits under "More details".
 */
export function MockLogDialog({ log, initialType = 'full', onClose, onSave }: {
  log: MockLog | null; initialType?: MockTestType; onClose: () => void; onSave: (id: string | null, input: MockLogInput) => Promise<string | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const start = initialRows(log);
  // The last provider is remembered on this device; the dialog only renders in the browser.
  const remembered = log?.provider ?? window.localStorage.getItem(PROVIDER_KEY) ?? '';
  const [testType, setTestType] = useState<MockTestType>(log?.testType ?? initialType);
  const [providerChoice, setProviderChoice] = useState(remembered ? (known(remembered) ? remembered : OTHER) : '');
  const [otherProvider, setOtherProvider] = useState(remembered && !known(remembered) ? remembered : '');
  const [testName, setTestName] = useState(log?.testName ?? '');
  const [testDate, setTestDate] = useState(log?.testDate ?? localToday());
  const [pickDate, setPickDate] = useState(!!log && ![localToday(), yesterday()].includes(log.testDate));
  const [overallScore, setOverallScore] = useState(text(log?.overallScore ?? null));
  const [overallPercentile, setOverallPercentile] = useState(text(log?.overallPercentile ?? null));
  const [notes, setNotes] = useState(log?.notes ?? '');
  const [full, setFull] = useState(start.full);
  const [single, setSingle] = useState(start.single);
  const [section, setSection] = useState<MockSection | ''>(start.section);
  const hasExtras = !!log && (log.overallPercentile !== null || !!log.notes || log.sections.some(s => s.sectionScore !== null || s.percentile !== null || s.unansweredQuestions !== null));
  const [more, setMore] = useState(hasExtras);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => { dialog.current?.showModal(); }, []);

  const provider = providerChoice === OTHER ? otherProvider : providerChoice;
  const row = (r: Row, s: MockSection) => ({ section: s, totalQuestions: toNumber(r.total) ?? NaN, correctAnswers: toNumber(r.correct) ?? NaN,
    unansweredQuestions: toNumber(r.unanswered), sectionScore: toNumber(r.score), percentile: toNumber(r.percentile) });
  const input: MockLogInput = {
    testType, provider: provider.trim(), testName: testName.trim() || null, testDate, notes: notes.trim() || null,
    overallScore: testType === 'full' ? toNumber(overallScore) : null, overallPercentile: testType === 'full' ? toNumber(overallPercentile) : null,
    sections: testType === 'full' ? MOCK_SECTIONS.map(s => row(full[s], s)) : section ? [row(single, section)] : [],
  };
  const errors = validateMockLog(input, localToday());
  const show = (key: string) => attempted ? errors[key] : undefined;
  const rowsShown: [MockSection, Row][] = testType === 'full' ? MOCK_SECTIONS.map(s => [s, full[s]]) : section ? [[section, single]] : [];
  const setRow = (s: MockSection, patch: Partial<Row>) => testType === 'full' ? setFull(current => ({ ...current, [s]: { ...current[s], ...patch } })) : setSingle(current => ({ ...current, ...patch }));
  const valid = (r: Row) => { const total = toNumber(r.total), correct = toNumber(r.correct); return total !== null && total > 0 && correct !== null && correct >= 0 && correct <= total ? { total, correct } : null; };
  const counted = rowsShown.flatMap(([s, r]) => { const v = valid(r); return v ? [{ section: s, totalQuestions: v.total, correctAnswers: v.correct, unansweredQuestions: null, accuracy: 0, sectionScore: null, percentile: null }] : []; });
  const overall = counted.length === rowsShown.length && counted.length ? aggregateAccuracy(counted) : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (Object.keys(errors).length) {
      setAttempted(true); setProblem('Fill in the highlighted fields.');
      // Problems in the optional fields open "More details" so they can be seen.
      if (Object.keys(errors).some(k => /\.(unanswered|sectionScore|percentile)|overallPercentile|notes/.test(k))) setMore(true);
      requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus());
      return;
    }
    setSaving(true); setProblem('');
    const failure = await onSave(log?.id ?? null, input);
    setSaving(false);
    if (failure) { setProblem(failure); return; }
    window.localStorage.setItem(PROVIDER_KEY, input.provider);
    onClose();
  }

  const chips = <T extends string>(name: string, options: readonly (readonly [T, string])[], value: string, set: (v: T) => void, invalid?: boolean) =>
    <div className={styles.chips} role="radiogroup" aria-label={name} aria-invalid={invalid || undefined}>
      {options.map(([v, label]) => <label key={v} data-selected={value === v || undefined}>
        <input type="radio" name={name} value={v} checked={value === v} onChange={() => set(v)} />{label}</label>)}
    </div>;
  const numberInput = (label: string, value: string, set: (v: string) => void, errorKey: string, min: number, max: number, step = 1, placeholder = '') =>
    <input type="number" inputMode={step === 1 ? 'numeric' : 'decimal'} min={min} max={max} step={step} aria-label={label} value={value} placeholder={placeholder}
      onChange={e => set(e.target.value)} aria-invalid={!!show(errorKey) || undefined} />;
  const sectionError = (s: MockSection) => show(`${s}.correctAnswers`) || show(`${s}.totalQuestions`);

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onCancel={e => { e.preventDefault(); if (!saving) onClose(); }}
    onClick={e => { if (e.target === e.currentTarget && !saving) onClose(); }}>
    <form className={styles.form} onSubmit={submit} onChange={() => { if (problem && !saving) setProblem(''); }} noValidate>
      <header className={styles.dialogHead}>
        <div>
          <h2 id={titleId}>{log ? 'Edit test' : testType === 'full' ? 'Log a full mock' : 'Log a sectional'}</h2>
          <div className={styles.typeSwitch} role="radiogroup" aria-label="Test type">
            {([['full', 'Full mock'], ['sectional', 'Sectional']] as const).map(([v, label]) => <label key={v} data-selected={testType === v || undefined}>
              <input type="radio" name="testType" value={v} checked={testType === v} onChange={() => setTestType(v)} />{label}</label>)}
          </div>
        </div>
        <button type="button" className={styles.close} onClick={onClose} disabled={saving} aria-label="Close">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </header>

      <div className={styles.dialogBody}>
        <div className={styles.step}>
          <span className={styles.stepLabel}>Provider</span>
          {chips('Provider', [...MOCK_PROVIDERS.map(p => [p, p] as const), [OTHER, 'Other'] as const], providerChoice, setProviderChoice, !!show('provider'))}
          {providerChoice === OTHER && <input className={styles.inlineInput} aria-label="Provider name" value={otherProvider} onChange={e => setOtherProvider(e.target.value)}
            placeholder="Which platform?" maxLength={80} aria-invalid={!!show('provider') || undefined} autoFocus />}
          {show('provider') && <small className={styles.fieldError}>{show('provider')}</small>}
        </div>

        <div className={styles.stepRow}>
          <div className={styles.step}>
            <span className={styles.stepLabel}>Date taken</span>
            <div className={styles.dateRow}>
              {chips('Date taken', [['today', 'Today'], ['yesterday', 'Yesterday'], ['pick', 'Earlier']] as const,
                pickDate ? 'pick' : testDate === localToday() ? 'today' : testDate === yesterday() ? 'yesterday' : 'pick',
                v => { if (v === 'pick') setPickDate(true); else { setPickDate(false); setTestDate(v === 'today' ? localToday() : yesterday()); } })}
              {pickDate && <input type="date" className={styles.inlineInput} aria-label="Date taken" value={testDate} max={localToday()} onChange={e => setTestDate(e.target.value)} aria-invalid={!!show('testDate') || undefined} />}
            </div>
            {show('testDate') && <small className={styles.fieldError}>{show('testDate')}</small>}
          </div>
          <label className={styles.step}>
            <span className={styles.stepLabel}>Test name <em>Optional</em></span>
            <input className={styles.inlineInput} value={testName} onChange={e => setTestName(e.target.value)} placeholder="e.g. Official Mock 3" maxLength={120} />
          </label>
        </div>

        {testType === 'sectional' && <div className={styles.step}>
          <span className={styles.stepLabel}>Section</span>
          {chips('Section', MOCK_SECTIONS.map(s => [s, MOCK_SECTION_LABELS[s]] as const), section, setSection, !!show('section'))}
          {show('section') && <small className={styles.fieldError}>{show('section')}</small>}
        </div>}

        {rowsShown.length > 0 && <div className={styles.step}>
          <span className={styles.stepLabel}>Correct answers</span>
          <div className={styles.scoreCards} data-count={rowsShown.length}>
            {rowsShown.map(([s, r]) => { const v = valid(r); return <div key={s} className={styles.scoreCard} data-subject={s} data-invalid={!!sectionError(s) || undefined}>
              <span className={styles.scoreCardTitle}>{MOCK_SECTION_LABELS[s]}</span>
              <div className={styles.fraction}>
                {numberInput(`${MOCK_SECTION_LABELS[s]} correct answers`, r.correct, value => setRow(s, { correct: value }), `${s}.correctAnswers`, 0, 200, 1, '–')}
                <span aria-hidden="true">/</span>
                {numberInput(`${MOCK_SECTION_LABELS[s]} total questions`, r.total, value => setRow(s, { total: value }), `${s}.totalQuestions`, 1, 200, 1, 'Qs')}
              </div>
              <output className={styles.accuracyPill} data-empty={!v || undefined} aria-live="polite">{v ? <>{formatPercent(accuracyOf(v.correct, v.total))}<span> accuracy</span></> : 'Accuracy'}</output>
              {sectionError(s) && <small className={styles.fieldError}>{sectionError(s)}</small>}
            </div>; })}
          </div>
        </div>}

        {testType === 'full' && <label className={styles.overallScore}>
          <span className={styles.stepLabel}>Overall GMAT score <em>Optional</em></span>
          {numberInput('Overall GMAT score', overallScore, setOverallScore, 'overallScore', MOCK_SCORE_RANGE.overall[0], MOCK_SCORE_RANGE.overall[1], 5, '205–805')}
          {show('overallScore') && <small className={styles.fieldError}>{show('overallScore')}</small>}
        </label>}

        {rowsShown.length > 0 && <details className={styles.more} open={more} onToggle={e => setMore(e.currentTarget.open)}>
          <summary>More details <span>Section scores, percentiles, unanswered, notes</span></summary>
          <div className={styles.moreBody}>
            {testType === 'full' && <label className={styles.field} data-optional>
              <span>Overall percentile</span>
              {numberInput('Overall percentile', overallPercentile, setOverallPercentile, 'overallPercentile', 0, 100, 0.1, '0–100')}
              {show('overallPercentile') && <small className={styles.fieldError}>{show('overallPercentile')}</small>}
            </label>}
            <div className={styles.tableWrap}><table className={styles.entryTable}>
              <thead><tr><th scope="col"><span className={styles.srOnly}>Measure</span></th>{rowsShown.map(([s]) => <th key={s} scope="col">{MOCK_SECTION_LABELS[s]}</th>)}</tr></thead>
              <tbody>{([['score', 'Section score', 'sectionScore', 60, 90, 1, '60–90'], ['percentile', 'Percentile', 'percentile', 0, 100, 0.1, '0–100'], ['unanswered', 'Unanswered', 'unansweredQuestions', 0, 200, 1, '0']] as const)
                .map(([key, label, errorKey, min, max, step, placeholder]) => <tr key={key}><th scope="row">{label}</th>{rowsShown.map(([s, r]) =>
                  <td key={s}>{numberInput(`${MOCK_SECTION_LABELS[s]} ${label.toLowerCase()}`, r[key], value => setRow(s, { [key]: value }), `${s}.${errorKey}`, min, max, step, placeholder)}</td>)}</tr>)}</tbody>
            </table></div>
            {rowsShown.flatMap(([s]) => ['sectionScore', 'percentile', 'unansweredQuestions'].flatMap(k => show(`${s}.${k}`) ? [`${MOCK_SECTION_LABELS[s]}: ${show(`${s}.${k}`)}`] : []))
              .map(m => <small key={m} className={styles.fieldError}>{m}</small>)}
            <label className={styles.field} data-optional>
              <span>Notes</span>
              <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} maxLength={2000} placeholder="What went well, what to review" />
            </label>
          </div>
        </details>}
      </div>

      <footer className={styles.dialogFoot}>
        {problem ? <p className={styles.inlineError} role="alert">{problem}</p>
          : <p className={styles.summary}>{overall !== null ? <><strong>{formatPercent(overall)}</strong> {testType === 'full' ? 'overall accuracy' : `${section ? MOCK_SECTION_LABELS[section] : ''} accuracy`}</> : testType === 'sectional' && !section ? 'Choose the section' : 'Enter your correct answers'}</p>}
        <div>
          <button type="button" className={styles.secondary} onClick={onClose} disabled={saving}>Cancel</button>
          <button className={styles.primary} disabled={saving}>{saving ? 'Saving…' : 'Save mock'}</button>
        </div>
      </footer>
    </form>
  </dialog>;
}
