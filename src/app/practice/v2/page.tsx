import { redirect } from 'next/navigation';

// The V2 Practice log is retired: worksheets open as files from the course page. Saved worksheet
// logs remain in the database. Its components stay in this folder in case the log returns.
export default function V2PracticeLogPage() {
  redirect('/schedule/v2');
}
