import assert from 'node:assert/strict';
import test from 'node:test';
import { parseV2BulkStudents } from '../src/lib/v2BulkEnrollment.ts';

// Synthetic names and addresses only.
test('a list pasted from a spreadsheet gives one student per email', () => {
  const pasted = ['Full Name,Email address', 'Asha Rao ,asha.rao@example.edu', 'Ravi Kumar\travi.kumar@example.edu', ',', ',', 'ASHA RAO,Asha.Rao@Example.edu', 'mira@example.edu', 'Careers,', ''].join('\n');
  const { students, skipped } = parseV2BulkStudents(pasted);
  assert.deepEqual(students, [
    { name: 'Asha Rao', email: 'asha.rao@example.edu' },
    { name: 'Ravi Kumar', email: 'ravi.kumar@example.edu' },
    { name: 'mira', email: 'mira@example.edu' },
  ]);
  assert.equal(skipped, 2, 'the header and the "Careers" row have no email');
});

test('email first, quoted cells and Windows line endings are read too', () => {
  assert.deepEqual(parseV2BulkStudents('"dev@example.edu","Dev Shah"\r\nnot-an-email, Someone').students, [{ name: 'Dev Shah', email: 'dev@example.edu' }]);
  assert.deepEqual(parseV2BulkStudents('').students, []);
});
