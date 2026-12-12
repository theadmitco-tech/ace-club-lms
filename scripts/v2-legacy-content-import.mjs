// Builds a one-transaction SQL script that recreates selected sessions of the earlier course site as
// V2 subject courses (Quant, Verbal, DI). The script acts as a named Production Admin and calls the
// same database functions as the Admin screens, so every validation and audit applies. It reads a
// CSV export of the earlier materials and never connects to a database itself.
//
// Usage: node scripts/v2-legacy-content-import.mjs <materials.csv> <admin-email> <output.sql>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isV2ContentUrl, isV2TemplateDraft } from '../src/lib/v2Templates.ts';

const NAMESPACE = 'legacy-content-import-2026-12';
const KINDS = { pre_read: 'preSessionReads', video: 'recordings', session_material: 'postSessionReads', worksheet: 'materials' };
const LIBRARIES = [
  { product: 'quant', title: 'Quant', pick: row => row.course === 'Aug 7th Batch' && /^QA \d/.test(row.session), order: row => Number(row.session.match(/^QA (\d+)/)[1]), name: row => row.session },
  { product: 'verbal', title: 'Verbal', pick: row => row.course === 'Aug 7th Batch' && /^VA \d/.test(row.session), order: row => Number(row.session.match(/^VA (\d+)/)[1]), name: row => row.session },
  { product: 'di', title: 'DI', pick: row => row.course === 'Data Interpretation - CC' && Number(row.session_number) >= 1 && Number(row.session_number) <= 4,
    order: row => Number(row.session_number), name: row => `DI ${row.session_number}: ${row.session}` },
];

/** A stable UUID (version 5 layout) for an identity string, so re-running produces the same keys. */
export function stableId(...parts) {
  const h = createHash('sha256').update([NAMESPACE, ...parts].join('\u0000')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** RFC 4180 CSV with a header row; quoted fields may contain commas, quotes and newlines. */
export function parseCsv(text) {
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); field = ''; if (row.some(v => v !== '')) rows.push(row); row = []; }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some(v => v !== '')) rows.push(row); }
  const [header, ...body] = rows;
  return body.map(values => Object.fromEntries(header.map((name, i) => [name, values[i] === 'null' ? '' : (values[i] ?? '')])));
}

/** The link a student opens: the video, the file, or the Notion page (taken out of embed code when needed). */
export function sourceUrl(row) {
  const raw = (row.type === 'video' ? row.video_url : row.type === 'pre_read' ? row.notion_url || row.file_url : row.file_url).trim();
  const embedded = raw.match(/<iframe[^>]*\ssrc="([^"]+)"/i);
  return embedded ? embedded[1].trim() : raw;
}

export function buildImport(rows) {
  const skipped = [], warnings = [], libraries = [], worksheetCounts = [];
  for (const library of LIBRARIES) {
    const picked = rows.filter(library.pick);
    const bySession = new Map();
    for (const row of picked) { const key = `${library.order(row)}\u0000${row.session}`; if (!bySession.has(key)) bySession.set(key, []); bySession.get(key).push(row); }
    const sessions = [...bySession.entries()].sort(([a], [b]) => Number(a.split('\u0000')[0]) - Number(b.split('\u0000')[0])).map(([, items]) => {
      const first = items[0];
      const content = { preSessionReads: [], recordings: [], postSessionReads: [], materials: [] };
      for (const row of items.toSorted((a, b) => a.created_at.localeCompare(b.created_at) || a.material_id.localeCompare(b.material_id))) {
        const kind = KINDS[row.type];
        const url = sourceUrl(row), title = row.title.trim();
        if (!kind) { skipped.push({ row, reason: `unknown type ${row.type}` }); continue; }
        if (!url) { skipped.push({ row, reason: 'no file or link on the earlier site' }); continue; }
        if (!isV2ContentUrl(url)) { skipped.push({ row, reason: 'link format not accepted by V2' }); continue; }
        if (!title || title.length > 120) { skipped.push({ row, reason: 'title missing or over 120 characters' }); continue; }
        if (/^https:\/\/app\.notion\.com\//.test(url)) warnings.push({ row, note: 'private Notion workspace link; students see it only if the page is shared publicly' });
        content[kind].push({ key: stableId('item', row.material_id), title, url });
        if (kind === 'materials') {
          const count = Number(row.questions);
          if (Number.isInteger(count) && count >= 1 && count <= 300) worksheetCounts.push({ url, title, count });
          else warnings.push({ row, note: 'worksheet has no question count; set it in the resource editor' });
        }
      }
      return { key: stableId('session', library.product, first.course, first.session_number, first.session), title: library.name(first), section: library.product, content };
    });
    const document = { title: library.title, summary: '', durationDays: 30, events: [], sessions };
    if (!sessions.length) throw new Error(`${library.title}: no sessions selected`);
    // The same check the Admin editor applies before saving a course template.
    if (!isV2TemplateDraft({ id: stableId('template', library.product), productCode: library.product, revision: 1, document })) throw new Error(`${library.title}: the course fails V2 validation`);
    libraries.push({ ...library, templateId: stableId('template', library.product), batchId: stableId('batch', library.product), document });
  }
  return { libraries, skipped, warnings, worksheetCounts };
}

const lit = value => `'${String(value).replaceAll("'", "''")}'`;
const json = value => `${lit(JSON.stringify(value))}::jsonb`;

export function importSql({ libraries, worksheetCounts }, adminEmail) {
  if (!/^[^\s@']+@[^\s@']+$/.test(adminEmail)) throw new Error('A valid Admin email is required');
  const lines = [
    '-- Recreates earlier course sessions as V2 subject courses (Quant, Verbal, DI). One transaction:',
    '-- any failure leaves the database unchanged. Run once in the Production SQL Editor.',
    'begin;',
    `select set_config('request.jwt.claim.sub', coalesce((select u.id::text from auth.users u join public.profiles p on p.id = u.id where lower(u.email) = lower(${lit(adminEmail)}) and p.role = 'admin' and p.is_active), ''), true);`,
    "do $$ begin if current_setting('request.jwt.claim.sub', true) = '' then raise exception 'The import Admin account was not found or is not an active Admin'; end if; end $$;",
    "select set_config('request.jwt.claims', json_build_object('sub', current_setting('request.jwt.claim.sub', true), 'role', 'authenticated')::text, true);",
    'set local role authenticated;',
  ];
  for (const library of libraries) {
    const request = { id: library.batchId, templateId: library.templateId, templateRevision: 1, expectedRevision: 0, requestId: stableId('batch-request', library.product), title: library.title, startDate: '', timeZone: 'Asia/Kolkata', events: null };
    const publication = { batchId: library.batchId, batchRevision: 1, expectedRevision: 0, requestId: stableId('publication-request', library.product), action: 'publish' };
    lines.push(`-- ${library.title}: ${library.document.sessions.length} sessions`,
      `select public.save_v2_template_draft(${lit(library.templateId)}, ${lit(library.product)}, 0, ${lit(stableId('template-request', library.product))}, ${json(library.document)});`,
      `select public.save_v2_batch_draft(${json(request)}, public.preview_v2_batch_draft(${json(request)})->>'fingerprint');`,
      `select public.save_v2_batch_publication(${json(publication)}, public.preview_v2_batch_publication(${json(publication)})->>'fingerprint');`);
  }
  lines.push('-- Worksheet question counts, so the practice log lists each question');
  for (const item of worksheetCounts) lines.push(`select public.set_v2_worksheet_question_count(${lit(item.url)}, ${lit(item.title)}, ${item.count});`);
  lines.push('commit;');
  return lines.join('\n') + '\n';
}

export function report({ libraries, skipped, warnings, worksheetCounts }) {
  const out = [];
  for (const library of libraries) {
    const items = library.document.sessions.flatMap(s => Object.values(s.content).flat());
    out.push(`${library.title}: ${library.document.sessions.length} sessions, ${items.length} items`);
    for (const s of library.document.sessions) out.push(`  ${s.title}  [pre ${s.content.preSessionReads.length} · rec ${s.content.recordings.length} · post ${s.content.postSessionReads.length} · ws ${s.content.materials.length}]`);
  }
  out.push(`Worksheet question counts set: ${worksheetCounts.length}`);
  out.push(`Skipped: ${skipped.length}`); for (const s of skipped) out.push(`  - ${s.row.session} / ${s.row.title}: ${s.reason}`);
  out.push(`Warnings: ${warnings.length}`); for (const w of warnings) out.push(`  - ${w.row.session} / ${w.row.title}: ${w.note}`);
  return out.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [csvPath, adminEmail, outPath] = process.argv.slice(2);
  if (!csvPath || !adminEmail || !outPath) { console.error('Usage: node scripts/v2-legacy-content-import.mjs <materials.csv> <admin-email> <output.sql>'); process.exit(1); }
  const plan = buildImport(parseCsv(readFileSync(csvPath, 'utf8')));
  writeFileSync(outPath, importSql(plan, adminEmail), { mode: 0o600 });
  console.log(report(plan));
}
