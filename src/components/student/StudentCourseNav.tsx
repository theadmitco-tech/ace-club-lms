'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';

const ITEMS = [
  { key: 'quant', label: 'Quant' },
  { key: 'verbal', label: 'Verbal' },
  { key: 'di', label: 'DI' },
  { key: 'live', label: 'Live classes' },
  { key: 'mocks', label: 'Mocks' },
  { key: 'practice', label: 'Practice log' },
] as const;
const COURSE_PATH = /^(\/schedule\/v2\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/live\/[^/]+)?$/i;

/**
 * Subject links use the shared learning entry point; Live classes opens the registered cohort.
 */
export function StudentCourseNav({ className }: { className?: string }) {
  const pathname = usePathname() ?? '';
  const params = useSearchParams();
  const match = pathname.match(COURSE_PATH);
  const base = '/schedule/v2';
  const active = pathname === '/mocks' ? 'mocks'
    : pathname === '/practice/v2' || /^\/schedule\/v2\/[^/]+\/worksheet\//.test(pathname) ? 'practice'
    : match?.[2] || (match && params?.get('view') === 'live') ? 'live'
      : match ? params?.get('subject') ?? null : null;
  const href = (key: string) => key === 'mocks' ? '/mocks' : key === 'practice' ? '/practice/v2' : key === 'live' ? `${base}?view=live` : `${base}?subject=${key}`;
  return <nav className={className} aria-label="Student navigation">
    <span role="group" aria-label="Course subjects" data-subjects>
      {ITEMS.slice(0, 3).map(item => <Link key={item.key} href={href(item.key)} aria-current={active === item.key ? 'page' : undefined} prefetch={false}>{item.label}</Link>)}
    </span>
    {ITEMS.slice(3).map(item => <Link key={item.key} href={href(item.key)} aria-current={active === item.key ? 'page' : undefined} prefetch={false}>{item.label}</Link>)}
  </nav>;
}
