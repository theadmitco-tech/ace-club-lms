/**
 * Notion now returns each record wrapped one level deeper ({ value: { value, role } }) than the
 * renderer and our content checks expect ({ value, role }). This unwraps that extra level and leaves
 * records already in the expected shape as they are. A new object is returned; the input is unchanged.
 */
export function normalizeNotionRecordMap<T>(recordMap: T): T {
  if (!recordMap || typeof recordMap !== 'object') return recordMap;
  const result: Record<string, unknown> = { ...(recordMap as Record<string, unknown>) };
  for (const [table, rows] of Object.entries(result)) {
    if (table === 'signed_urls' || table === 'preview_images' || table === 'collection_query' || !rows || typeof rows !== 'object' || Array.isArray(rows)) continue;
    const unwrapped: Record<string, unknown> = {};
    for (const [id, entry] of Object.entries(rows as Record<string, unknown>)) {
      const record = entry as { value?: { value?: unknown; role?: unknown; id?: unknown }; role?: unknown } | null;
      const inner = record?.value?.value;
      unwrapped[id] = record && record.value && inner && typeof inner === 'object' && !('id' in record.value)
        ? { ...record, role: record.value.role ?? record.role, value: inner } : entry;
    }
    result[table] = unwrapped;
  }
  return result as T;
}
