import { NextRequest, NextResponse } from 'next/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import { createClient } from '@/utils/supabase/server';
import { requireAdmin } from '@/lib/server/requireAdmin';
import { isV2ContentPublishingEnabled } from '@/lib/server/v2ContentPublishing';
import { isV2MeetingBatchId } from '@/lib/v2Meetings';
import { isV2ProductCode } from '@/lib/v2Products';

export async function POST(request: NextRequest) {
  const authorization = await requireAdmin();
  if (!authorization.authorized) return authorization.response;
  if (!isV2ContentPublishingEnabled()) return NextResponse.json({ error: 'Manual enrollment is unavailable.' }, { status: 404 });
  try {
    const input = await request.json();
    if (!input || !isV2MeetingBatchId(input.requestId) || !isV2ProductCode(input.product)
      || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 500
      || typeof input.live !== 'boolean' || !(input.batchId === null || isV2MeetingBatchId(input.batchId))
      || (input.live && !input.batchId)) return NextResponse.json({ error: 'Select course access and a reason; live access requires a batch.' }, { status: 400 });
    const client = await createClient();
    let studentId = input.studentId;
    if (!studentId) {
      const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !name || name.length > 120) return NextResponse.json({ error: 'A valid student name and email are required.' }, { status: 400 });
      const { data: profile, error } = await client.from('profiles').select('id,role').ilike('email', email.replaceAll('%', '\\%').replaceAll('_', '\\_')).maybeSingle();
      if (error) return NextResponse.json({ error: 'Account lookup failed. No account was created.' }, { status: 503 });
      if (profile && profile.role !== 'student') return NextResponse.json({ error: 'This email belongs to a non-student account.' }, { status: 409 });
      studentId = profile?.id;
      if (!studentId) {
        const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
        if (!url || !key) return NextResponse.json({ error: 'Account creation is unavailable. Server configuration is required.' }, { status: 503 });
        const service = createServiceClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
        const created = await service.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: name } });
        if (created.error || !created.data.user) return NextResponse.json({ error: 'Account creation could not be confirmed. Search for the account before retrying.' }, { status: 409 });
        studentId = created.data.user.id;
      }
    }
    if (!isV2MeetingBatchId(studentId)) return NextResponse.json({ error: 'A valid student is required.' }, { status: 400 });
    const { data, error } = await client.rpc('grant_v2_manual_enrollment', {
      p_request: input.requestId, p_student: studentId, p_product: input.product,
      p_batch: input.batchId, p_live: input.live, p_reason: input.reason.trim(),
    });
    if (error || data?.studentId !== studentId) return NextResponse.json({ error: error?.message?.includes('active live batch')
      ? 'This student already has an active live batch. End the previous enrollment and live seat before transferring.'
      : error?.message?.includes('full') ? 'The selected live batch is full.'
      : 'Access was not granted. Check the student, published library sources and batch availability. A newly created account can be found in Students.' }, { status: 409 });
    return NextResponse.json({ studentId, expiresAt: data.expiresAt });
  } catch { return NextResponse.json({ error: 'Enrollment could not be confirmed. Reload the student record before retrying.' }, { status: 503 }); }
}
