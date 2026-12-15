'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { accuracyOf, formatPercent, MOCK_PROVIDERS, MOCK_SCORE_RANGE, MOCK_SECTION_LABELS, MOCK_SECTIONS, MOCK_STANDARD_QUESTIONS, validateMockLog,
  type MockLog, type MockLogInput, type MockSection, type MockTestType } from '@/lib/mockLogs';
import styles from './mocks.module.css';

type Row = { total: string; correct: string; unanswered: string; score: string; percentile: string };
const PROVIDER_KEY = 'ace-club:last-mock-provider';
const blank = (total = ''): Row => ({ total, correct: '', unanswered: '', score: '', percentile: '' });
const text = (value: number | null) => value === null ? '' : String(value);
const toNumber = (value: string) => value.trim() === '' ? null : Number(value);
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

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
 * One dialog for logging or editing a test. The fields follow the test type: a full mock shows all three
 * sections with standard question counts filled in; a sectional shows one section. Accuracy is worked out.
 */
export function MockLogDialog({ log, onClose, onSave }: { log: MockLog | null; onClose: () => void; onSave: (id: string | null, input: MockLogInput) => Promise<string | null> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const start = initialRows(log);
  const [testType, setTestType] = useState<MockTestType>(log?.testType ?? 'full');
  // The last provider is remembered on this device for the next entry; the dialog only renders in the browser.
  const [provider, setProvider] = useState(() => log?.provider ?? window.localStorage.getItem(PROVIDER_KEY) ?? '');
  const [testName, setTestName] = useState(log?.testName ?? '');
  const [testDate, setTestDate] = useState(log?.testDate ?? localToday());
  const [overallScore, setOverallScore] = useState(text(log?.overallScore ?? null));
  const [overallPercentile, setOverallPercentile] = useState(text(log?.overallPercentile ?? null));
  const [notes, setNotes] = useState(log?.notes ?? '');
  const [full, setFull] = useState(start.full);
  const [single, setSingle] = useState(start.single);
  const [section, setSection] = useState<MockSection | ''>(start.section);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => { dialog.current?.showModal(); }, []);

  const row = (r: Row, s: MockSection) => ({ section: s, totalQuestions: toNumber(r.total) ?? NaN, correctAnswers: toNumber(r.correct) ?? NaN,
    unansweredQuestions: toNumber(r.unanswered), sectionScore: toNumber(r.score), percentile: toNumber(r.percentile) });
  const input: MockLogInput = {
    testType, provider: provider.trim(), testName: testName.trim() || null, testDate, notes: notes.trim() || null,
    overallScore: testType === 'full' ? toNumber(overallScore) : null, overallPercentile: testType === 'full' ? toNumber(overallPercentile) : null,
    sections: testType === 'full' ? MOCK_SECTIONS.map(s => row(full[s], s)) : section ? [row(single, section)] : [],
  };
  const errors = validateMockLog(input, localToday());
  const show = (key: string) => attempted ? errors[key] : undefined;
  const busy = saving;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (Object.keys(errors).length) {
      setAttempted(true); setProblem('Some fields need attention.');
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

  const accuracy = (r: Row) => { const total = toNumber(r.total), correct = toNumber(r.correct); return total && correct !== null && correct >= 0 && correct <= total ? formatPercent(accuracyOf(correct, total)) : '—'; };
  const field = (key: string, label: string, value: string, set: (v: string) => void, props: React.InputHTMLAttributes<HTMLInputElement> = {}, optional = false) =>
    <label className={styles.field} data-optional={optional || undefined}>
      <span>{label}{optional && <em>Optional</em>}</span>
      <input value={value} onChange={e => set(e.target.value)} aria-invalid={!!show(key) || undefined} {...props} />
      {show(key) && <small className={styles.fieldError}>{show(key)}</small>}
    </label>;
  const numberProps = (min: number, max: number, step = 1) => ({ type: 'number', inputMode: step === 1 ? 'numeric' as const : 'decimal' as const, min, max, step });
  const setRow = (s: MockSection, patch: Partial<Row>) => setFull(current => ({ ...current, [s]: { ...current[s], ...patch } }));
  const cell = (s: MockSection, key: keyof Row, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => {
    const errorKey = `${s}.${{ total: 'totalQuestions', correct: 'correctAnswers', unanswered: 'unansweredQuestions', score: 'sectionScore', percentile: 'percentile' }[key]}`;
    return <td key={s}><input aria-label={`${MOCK_SECTION_LABELS[s]} ${label}`} value={full[s][key]} onChange={e => setRow(s, { [key]: e.target.value })} aria-invalid={!!show(errorKey) || undefined} title={show(errorKey)} {...props} /></td>;
  };
  const tableErrors = MOCK_SECTIONS.flatMap(s => Object.entries(errors).filter(([k]) => k.startsWith(`${s}.`)).map(([, m]) => `${MOCK_SECTION_LABELS[s]}: ${m}`));

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
    onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <form className={styles.form} onSubmit={submit} noValidate>
      <header className={styles.dialogHead}>
        <div><h2 id={titleId}>{log ? 'Edit test' : 'Log a mock'}</h2><p>Record a test you took on another platform.</p></div>
        <button type="button" className={styles.close} onClick={onClose} disabled={busy} aria-label="Close">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </header>

      <div className={styles.dialogBody}>
        <fieldset className={styles.group}>
          <legend>Test type</legend>
          <div className={styles.segmented}>
            {([['full', 'Full mock'], ['sectional', 'Sectional']] as const).map(([value, label]) => <label key={value} data-selected={testType === value || undefined}>
              <input type="radio" name="testType" value={value} checked={testType === value} onChange={() => setTestType(value)} />{label}</label>)}
          </div>
        </fieldset>

        {testType === 'sectional' && <fieldset className={styles.group}>
          <legend>Section</legend>
          <div className={styles.segmented} aria-invalid={!!show('section') || undefined}>
            {MOCK_SECTIONS.map(s => <label key={s} data-selected={section === s || undefined}>
              <input type="radio" name="section" value={s} checked={section === s} onChange={() => setSection(s)} />{MOCK_SECTION_LABELS[s]}</label>)}
          </div>
          {show('section') && <small className={styles.fieldError}>{show('section')}</small>}
        </fieldset>}

        <div className={styles.grid3}>
          <label className={styles.field}><span>Provider</span>
            <input list="mock-providers" value={provider} onChange={e => setProvider(e.target.value)} placeholder="Search or type a name" maxLength={80} aria-invalid={!!show('provider') || undefined} autoComplete="off" />
            <datalist id="mock-providers">{MOCK_PROVIDERS.map(p => <option key={p} value={p} />)}</datalist>
            {show('provider') && <small className={styles.fieldError}>{show('provider')}</small>}
          </label>
          {field('testName', 'Test name or number', testName, setTestName, { placeholder: 'e.g. Official Mock 3', maxLength: 120 }, true)}
          {field('testDate', 'Date taken', testDate, setTestDate, { type: 'date', max: localToday() })}
        </div>

        {testType === 'full' ? <>
          <div className={styles.grid2}>
            {field('overallScore', 'Overall GMAT score', overallScore, setOverallScore, { ...numberProps(MOCK_SCORE_RANGE.overall[0], MOCK_SCORE_RANGE.overall[1], 5), placeholder: '205–805' }, true)}
            {field('overallPercentile', 'Overall percentile', overallPercentile, setOverallPercentile, { ...numberProps(0, 100, 0.1), placeholder: '0–100' }, true)}
          </div>
          <div className={styles.tableWrap}>
            <table className={styles.entryTable}>
              <thead><tr><th scope="col"><span className={styles.srOnly}>Measure</span></th>{MOCK_SECTIONS.map(s => <th key={s} scope="col">{MOCK_SECTION_LABELS[s]}</th>)}</tr></thead>
              <tbody>
                <tr><th scope="row">Total questions</th>{MOCK_SECTIONS.map(s => cell(s, 'total', 'total questions', numberProps(1, 200)))}</tr>
                <tr><th scope="row">Correct answers</th>{MOCK_SECTIONS.map(s => cell(s, 'correct', 'correct answers', { ...numberProps(0, 200), placeholder: '0' }))}</tr>
                <tr className={styles.computed}><th scope="row">Accuracy</th>{MOCK_SECTIONS.map(s => <td key={s} aria-live="polite">{accuracy(full[s])}</td>)}</tr>
                <tr className={styles.optionalRow}><th scope="row">Section score <em>Optional</em></th>{MOCK_SECTIONS.map(s => cell(s, 'score', 'section score', { ...numberProps(60, 90), placeholder: '60–90' }))}</tr>
                <tr className={styles.optionalRow}><th scope="row">Percentile <em>Optional</em></th>{MOCK_SECTIONS.map(s => cell(s, 'percentile', 'percentile', { ...numberProps(0, 100, 0.1), placeholder: '0–100' }))}</tr>
                <tr className={styles.optionalRow}><th scope="row">Unanswered <em>Optional</em></th>{MOCK_SECTIONS.map(s => cell(s, 'unanswered', 'unanswered questions', { ...numberProps(0, 200), placeholder: '0' }))}</tr>
              </tbody>
            </table>
          </div>
          {attempted && tableErrors.length > 0 && <ul className={styles.errorList}>{tableErrors.map(m => <li key={m}>{m}</li>)}</ul>}
        </> : <div className={styles.grid3}>
          {field(`${section}.totalQuestions`, 'Total questions', single.total, v => setSingle(r => ({ ...r, total: v })), { ...numberProps(1, 200), placeholder: 'e.g. 20' })}
          {field(`${section}.correctAnswers`, 'Correct answers', single.correct, v => setSingle(r => ({ ...r, correct: v })), numberProps(0, 200))}
          <div className={styles.field}><span>Accuracy</span><output className={styles.output} aria-live="polite">{accuracy(single)}</output></div>
          {field(`${section}.sectionScore`, 'Section score', single.score, v => setSingle(r => ({ ...r, score: v })), { ...numberProps(60, 90), placeholder: '60–90' }, true)}
          {field(`${section}.percentile`, 'Percentile', single.percentile, v => setSingle(r => ({ ...r, percentile: v })), { ...numberProps(0, 100, 0.1), placeholder: '0–100' }, true)}
          {field(`${section}.unansweredQuestions`, 'Unanswered', single.unanswered, v => setSingle(r => ({ ...r, unanswered: v })), numberProps(0, 200), true)}
        </div>}

        <label className={styles.field} data-optional>
          <span>Notes<em>Optional</em></span>
          <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} maxLength={2000} placeholder="What went well, what to review" aria-invalid={!!show('notes') || undefined} />
        </label>
      </div>

      <footer className={styles.dialogFoot}>
        {problem ? <p className={styles.inlineError} role="alert">{problem}</p> : <span />}
        <div>
          <button type="button" className={styles.secondary} onClick={onClose} disabled={busy}>Cancel</button>
          <button className={styles.primary} disabled={busy}>{saving ? 'Saving…' : 'Save mock'}</button>
        </div>
      </footer>
    </form>
  </dialog>;
}
