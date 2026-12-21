/** A student read from a pasted list, for enrolling several students at once. */
export type V2BulkStudent = { name: string; email: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Reads "Name, email" lines pasted from a spreadsheet (comma- or tab-separated, either order).
 * Header rows, blank rows and rows without an email are skipped; a repeated email is kept once.
 * A row with only an email uses the part before "@" as the name.
 */
export function parseV2BulkStudents(text: string): { students: V2BulkStudent[]; skipped: number } {
  const students: V2BulkStudent[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split(/[,\t;]/).map(cell => cell.replace(/^"|"$/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!cells.length) continue;
    const email = cells.find(cell => EMAIL.test(cell))?.toLowerCase();
    if (!email || email.length > 254) { skipped++; continue; }
    if (seen.has(email)) continue;
    seen.add(email);
    const name = cells.filter(cell => cell.toLowerCase() !== email).join(' ').slice(0, 120).trim() || email.split('@')[0];
    students.push({ name, email });
  }
  return { students, skipped };
}
