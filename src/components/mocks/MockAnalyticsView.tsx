import { formatPercent, MOCK_SECTION_LABELS, MOCK_SECTIONS, type MockAnalytics, type MockPoint, type MockSection } from '@/lib/mockLogs';
import { MockChart, type ChartSeries } from './MockChart';
import styles from './mocks.module.css';

export const SECTION_COLORS: Record<MockSection, string> = { quant: '#2f6b52', verbal: '#b0703a', di: '#4a6fa5' };
const bySection = (points: Record<MockSection, MockPoint[]>): ChartSeries[] => MOCK_SECTIONS.map(section => ({ key: section, label: MOCK_SECTION_LABELS[section], color: SECTION_COLORS[section], points: points[section] }));

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <div className={styles.stat}><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>;
}

/** Full-mock and sectional analytics, kept apart. Shared by the student Mocks page and the Admin student view. */
export function MockAnalyticsView({ analytics, headingLevel = 2 }: { analytics: MockAnalytics; headingLevel?: 2 | 3 }) {
  const H = `h${headingLevel}` as 'h2' | 'h3';
  const { full, sectional } = analytics;
  const sectionalTotal = MOCK_SECTIONS.reduce((n, s) => n + sectional.counts[s], 0);
  const sectionalScores = MOCK_SECTIONS.some(s => sectional.scores[s].length), sectionalPercentiles = MOCK_SECTIONS.some(s => sectional.percentiles[s].length);
  return <div className={styles.analytics}>
    <section className={styles.panel} aria-labelledby="full-mock-performance">
      <div className={styles.panelHead}><H id="full-mock-performance">Full mocks</H><p>Score and accuracy across the full-length tests you log.</p></div>
      <div className={styles.stats}>
        <Stat label="Taken" value={full.count} />
        <Stat label="Latest score" value={full.latestScore ?? '—'} />
        <Stat label="Highest score" value={full.highestScore ?? '—'} />
        {MOCK_SECTIONS.map(s => <Stat key={s} label={`${MOCK_SECTION_LABELS[s]} accuracy`} value={formatPercent(full.averageAccuracy[s])} />)}
      </div>
      {full.count ? <div className={styles.charts}>
        <MockChart title="Overall score" series={[{ key: 'overall', label: 'Overall score', color: '#1f3a2d', points: full.scores }]} empty="Add an overall score when you log a full mock to see it here." />
        <MockChart title="Section accuracy" unit="%" domain={[0, 100]} series={bySection(full.sectionAccuracy)} empty="No full mocks yet." />
        <MockChart title="Section scores" series={bySection(full.sectionScores)} empty="Section scores appear when you add them to a full mock." />
      </div> : <p className={styles.panelEmpty}>No full mocks logged yet. Log one to see your score and section accuracy over time.</p>}
    </section>

    <section className={styles.panel} aria-labelledby="sectional-performance">
      <div className={styles.panelHead}><H id="sectional-performance">Sectional tests</H><p>Accuracy by section across your sectional tests.</p></div>
      <div className={styles.stats}>
        {MOCK_SECTIONS.map(s => <Stat key={s} label={MOCK_SECTION_LABELS[s]} value={formatPercent(sectional.averageAccuracy[s])} note={`${sectional.counts[s]} ${sectional.counts[s] === 1 ? 'test' : 'tests'} · average accuracy`} />)}
      </div>
      {sectionalTotal ? <div className={styles.charts}>
        <MockChart title="Accuracy" unit="%" domain={[0, 100]} series={bySection(sectional.accuracy)} empty="No sectional tests yet." />
        {sectionalScores && <MockChart title="Section scores" series={bySection(sectional.scores)} empty="" />}
        {sectionalPercentiles && <MockChart title="Percentiles" unit="%" domain={[0, 100]} series={bySection(sectional.percentiles)} empty="" />}
      </div> : <p className={styles.panelEmpty}>No sectional tests logged yet.</p>}
    </section>
  </div>;
}
