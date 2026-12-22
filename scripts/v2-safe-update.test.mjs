import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';

// Supabase runs API requests with pg-safeupdate, which refuses any UPDATE or DELETE without a WHERE
// clause (error 21000). A local database does not load it, so this test reads the latest definition
// of every function instead and requires each UPDATE and DELETE in it to carry a WHERE clause.
const directory = new URL('../supabase/migrations/', import.meta.url);
const files = readdirSync(directory).filter(name => name.endsWith('.sql')).sort();

/** The latest body of each function, by name, across all migrations. */
function latestFunctions() {
  const latest = new Map();
  for (const file of files) {
    const sql = readFileSync(new URL(file, directory), 'utf8');
    for (const match of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\([\s\S]*?\bas\s+(\$\w*\$)([\s\S]*?)\2/gi))
      latest.set(match[1], { file, body: match[3] });
  }
  return latest;
}

/** UPDATE and DELETE statements in a body that have no WHERE clause. */
function unguarded(body) {
  const code = body.replace(/--[^\n]*/g, '');
  return [...code.matchAll(/\b(update\s+(?:only\s+)?public\.\w+\s+set|delete\s+from\s+(?:only\s+)?public\.\w+)\b([\s\S]*?)(?:;|$)/gi)]
    .filter(match => !/\bwhere\b/i.test(match[2]))
    .map(match => match[0].replace(/\s+/g, ' ').slice(0, 100));
}

test('every UPDATE and DELETE in a database function names its rows', () => {
  const problems = [];
  for (const [name, { file, body }] of latestFunctions())
    for (const statement of unguarded(body)) problems.push(`${name} (${file}): ${statement}`);
  assert.deepEqual(problems, []);
});

test('the check catches a single-row save without WHERE', () => {
  assert.equal(unguarded('begin update public.v2_study_plan set revision = revision + 1 returning * into v_row; end').length, 1);
  assert.equal(unguarded('begin update public.v2_study_plan set revision = revision + 1 where id returning * into v_row; end').length, 0);
  assert.equal(unguarded('begin delete from public.v2_things; end').length, 1);
});
