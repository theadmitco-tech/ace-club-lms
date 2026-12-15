'use client';
import { useEffect, useRef, useState } from 'react';
import type { MockPoint } from '@/lib/mockLogs';
import styles from './mocks.module.css';

export type ChartSeries = { key: string; label: string; color: string; points: MockPoint[] };
const H = 200, PAD = { top: 14, right: 16, bottom: 30, left: 40 };
const shortDate = (date: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/**
 * A small line chart: one step per logged test along the bottom, so tests on the same day stay apart.
 * Missing values simply have no point. A table with the same numbers is available to screen readers.
 */
export function MockChart({ title, series, domain, unit = '', empty }: { title: string; series: ChartSeries[]; domain?: [number, number]; unit?: string; empty: string }) {
  // Drawn at the card's real width so labels stay a constant, readable size.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(420);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const observer = new ResizeObserver(([entry]) => setW(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(el); return () => observer.disconnect();
  }, []);
  const shown = series.filter(s => s.points.length);
  const steps = [...new Map(shown.flatMap(s => s.points).toSorted((a, b) => a.date.localeCompare(b.date)).map(p => [p.id, p])).values()];
  const values = shown.flatMap(s => s.points.map(p => p.value));
  return <figure className={styles.chart}>
    <figcaption>
      <h4>{title}</h4>
      {shown.length > 1 && <ul className={styles.legend}>{shown.map(s => <li key={s.key} style={{ '--series': s.color } as React.CSSProperties}>{s.label}</li>)}</ul>}
    </figcaption>
    <div ref={box} className={styles.chartBox}>{!values.length ? <p className={styles.chartEmpty}>{empty}</p> : (() => {
      // Score axes snap to steps of 10 with some room around the values; percentages use their fixed range.
      const step = 10, min = Math.min(...values), max = Math.max(...values);
      const [low, high] = domain ?? [Math.floor((min - Math.max(step, (max - min) * .15)) / step) * step, Math.ceil((max + Math.max(step, (max - min) * .15)) / step) * step];
      const span = high - low || 1;
      const x = (id: string) => steps.length === 1 ? PAD.left + (W - PAD.left - PAD.right) / 2 : PAD.left + steps.findIndex(p => p.id === id) * (W - PAD.left - PAD.right) / (steps.length - 1);
      const y = (value: number) => PAD.top + (1 - (value - low) / span) * (H - PAD.top - PAD.bottom);
      // Ticks fall on round values: the smallest of these steps that gives at most five gaps.
      const tick = [1, 2, 5, 10, 20, 25, 50, 100].find(c => span / c <= 5) ?? 100;
      const ticks = Array.from({ length: Math.floor(span / tick) + 1 }, (_, i) => low + i * tick);
      const every = Math.ceil(steps.length / 6);
      return <>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className={styles.chartSvg} role="img" aria-label={`${title}: ${shown.map(s => `${s.label} from ${s.points[0].value}${unit} to ${s.points.at(-1)!.value}${unit}`).join('; ')}`}>
          {ticks.map(t => <g key={t}><line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className={styles.grid} />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className={styles.axis}>{Math.round(t)}{unit}</text></g>)}
          {steps.map((p, i) => (i % every === 0 || i === steps.length - 1) && <text key={p.id} x={x(p.id)} y={H - 8} textAnchor="middle" className={styles.axis}>{shortDate(p.date)}</text>)}
          {shown.map(s => <g key={s.key} style={{ color: s.color }}>
            {s.points.length > 1 && <polyline fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" points={s.points.map(p => `${x(p.id)},${y(p.value)}`).join(' ')} />}
            {s.points.map(p => <circle key={p.id} cx={x(p.id)} cy={y(p.value)} r="4" fill="#fff" stroke="currentColor" strokeWidth="2"><title>{`${s.label} · ${shortDate(p.date)} · ${p.label}: ${p.value}${unit}`}</title></circle>)}
          </g>)}
        </svg>
        <table className={styles.srOnly}><caption>{title}</caption><thead><tr><th>Test</th>{shown.map(s => <th key={s.key}>{s.label}</th>)}</tr></thead>
          <tbody>{steps.map(p => <tr key={p.id}><th>{shortDate(p.date)} · {p.label}</th>{shown.map(s => { const v = s.points.find(q => q.id === p.id)?.value; return <td key={s.key}>{v === undefined ? '—' : `${v}${unit}`}</td>; })}</tr>)}</tbody></table>
      </>;
    })()}</div>
  </figure>;
}
