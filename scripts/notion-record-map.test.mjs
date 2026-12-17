import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeNotionRecordMap } from '../src/lib/notionRecordMap.ts';
import { hasV2ReadingContent } from '../src/lib/v2ReadingPreview.ts';

const pageId = '3954e51784b8809dad27fde805cf0a7c';
const dashed = '3954e517-84b8-809d-ad27-fde805cf0a7c', child = '3954e517-84b8-80ca-9c88-c2857418e4c0';
const page = { id: dashed, type: 'page', alive: true, properties: { title: [['Synthetic reading']] }, content: [child] };
const text = { id: child, type: 'text', alive: true, parent_id: dashed, properties: { title: [['Synthetic paragraph']] } };

test('records in Notion\'s newer, doubly wrapped shape are unwrapped for the renderer and content check', () => {
  const wrapped = { block: { [dashed]: { spaceId: 's', value: { value: page, role: 'reader' } }, [child]: { spaceId: 's', value: { value: text, role: 'reader' } } }, collection: {}, signed_urls: { x: 'https://example.invalid' } };
  assert.equal(hasV2ReadingContent(wrapped, pageId), false, 'the wrapped shape is what made readings look empty');
  const normalized = normalizeNotionRecordMap(wrapped);
  assert.equal(hasV2ReadingContent(normalized, pageId), true);
  assert.deepEqual(normalized.block[dashed], { spaceId: 's', role: 'reader', value: page });
  assert.deepEqual(normalized.signed_urls, wrapped.signed_urls);
  assert.equal(wrapped.block[dashed].value.value, page, 'the input is not changed');
});

test('records already in the expected shape are left as they are', () => {
  const plain = { block: { [dashed]: { role: 'reader', value: page }, [child]: { role: 'reader', value: text } } };
  assert.deepEqual(normalizeNotionRecordMap(plain), plain);
  assert.equal(hasV2ReadingContent(normalizeNotionRecordMap(plain), pageId), true);
});
