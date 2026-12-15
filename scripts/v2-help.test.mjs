import assert from 'node:assert/strict';
import test from 'node:test';
import { parseV2HelpContent, v2HelpPhoneHref, V2_DEFAULT_HELP_QUESTIONS } from '../src/lib/v2Help.ts';

const valid = { questions: V2_DEFAULT_HELP_QUESTIONS, email: 'team@example.com', phone: '+91 98765-43210' };

test('Help content is accepted only when well formed, as the database requires', () => {
  assert.equal(parseV2HelpContent(valid), valid);
  assert.ok(parseV2HelpContent({ questions: [], email: '', phone: '' }));
  for (const bad of [
    { ...valid, email: 'team@example' }, { ...valid, email: 'a b@example.com' }, { ...valid, phone: '12345' }, { ...valid, phone: 'call us' },
    { ...valid, questions: [{ question: ' ', answer: 'x' }] }, { ...valid, questions: [{ question: 'Q', answer: '' }] },
    { ...valid, questions: [{ question: 'Q', answer: 'A', extra: 1 }] }, { ...valid, questions: Array(41).fill({ question: 'Q', answer: 'A' }) },
    { ...valid, questions: [{ question: 'Q', answer: 'x'.repeat(2001) }] }, { ...valid, extra: true }, { questions: [], email: '' },
  ]) assert.equal(parseV2HelpContent(bad), null, JSON.stringify(bad).slice(0, 80));
  assert.equal(v2HelpPhoneHref('+91 (987) 654-3210'), 'tel:+919876543210');
});
