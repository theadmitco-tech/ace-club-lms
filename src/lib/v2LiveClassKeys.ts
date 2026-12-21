/**
 * Identifier of the live class taught for a course session.
 *
 * Matches public.v2_live_class_key in the database: the first 128 bits of SHA-256 over
 * 'v2-live-class:' and the session key, written as a UUID. Publishing links every live class whose
 * identifier is derived from a published session, so the link survives any rename of either.
 */
export async function v2LiveClassKey(sessionKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`v2-live-class:${sessionKey.toLowerCase()}`));
  const hex = Array.from(new Uint8Array(digest).slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
