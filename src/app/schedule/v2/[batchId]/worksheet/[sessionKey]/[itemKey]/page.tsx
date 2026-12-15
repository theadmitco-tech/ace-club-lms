import { redirect } from 'next/navigation';

// Worksheets now open as files from the course page; earlier links to the worksheet beside its
// practice log return to that course.
export default async function V2WorksheetLogPage({ params }: { params: Promise<{ batchId: string }> }) {
  const { batchId } = await params;
  redirect(`/schedule/v2/${encodeURIComponent(batchId)}`);
}
