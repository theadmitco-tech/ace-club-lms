import type { V2ProductCode } from './v2Products';

export type V2Portal = {
  /** Paid at any time or granted by the programme team; Full Course includes each subject. */
  owned: V2ProductCode[];
  /** The single portal end date; null before any purchase. */
  expiresAt: string | null;
  open: boolean;
  /** Offered only after the portal has ended and something was bought before. */
  renewal: { amountPaise: number; currency: 'INR'; months: number } | null;
};

export type RecordedSubject = 'quant_crash' | 'verbal_crash' | 'di_crash';
export const RECORDED_SUBJECTS: { code: RecordedSubject; name: string }[] = [
  { code: 'quant_crash', name: 'Quant' }, { code: 'verbal_crash', name: 'Verbal' }, { code: 'di_crash', name: 'Data Insights' },
];

/** Savings against buying each new subject on its own; null when a price is missing or there's nothing saved. */
export function bundleSaving(single: number | null, total: number | null, count: number): number | null {
  if (single === null || total === null || count < 2) return null;
  const saving = single * count - total;
  return saving > 0 ? saving : null;
}
