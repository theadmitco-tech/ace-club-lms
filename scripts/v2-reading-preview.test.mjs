import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function load(file, dependencies = {}) {
  const exports = {};
  const source = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(source, { exports, URL, process: { env: {} }, require(name) {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return exports;
}
const helpers = load('src/lib/v2ReadingPreview.ts');
const presentation = load('src/lib/v2SessionPresentation.ts', { './v2CourseReadmes':load('src/lib/v2CourseReadmes.ts'), './v2Templates': load('src/lib/v2Templates.ts'), './v2ContentAssets':load('src/lib/v2ContentAssets.ts', { './v2Environment': load('src/lib/v2Environment.ts') }) });
const pageId = '123456781234123412341234567890ab';
const uuid = '12345678-1234-1234-1234-1234567890ab';
const paragraph = '22345678-1234-1234-1234-1234567890ab';
const content = () => ({ block: {
  [uuid]: { value: { id: uuid, type: 'page', alive: true, content: [paragraph] } },
  [paragraph]: { value: { id: paragraph, type: 'text', alive: true, properties: { title: [['Reading']] } } },
} });
test('stored PDF links use checked course identity and never forward a student-controlled storage path', () => {
  const source = '/api/materials/file?path=worksheets%2F00000000-0000-4000-8000-000000000001%2F00000000-0000-4000-8000-000000000002.pdf';
  const context = { mode: 'student', batchId: 'batch', sessionKey: 'session', itemKey: 'item' };
  assert.equal(presentation.v2CourseResourceHref(source, context), '/api/v2/materials/file?batchId=batch&sessionKey=session&itemKey=item');
  assert.equal(presentation.v2CourseResourceHref(source, { ...context, batchId: undefined }), null);
  assert.equal(presentation.v2CourseResourceHref(source, { ...context, mode: 'admin-preview' }), source.replace('/api/materials/file?', '/api/admin/v2/materials/file?'));
  for (const invalid of ['/api/materials/file?path=../private', `${source}&other=value`, 'javascript:alert(1)', '//example.test/private', 'https://user:password@example.test/private']) {
    assert.equal(presentation.v2CourseResourceHref(invalid, context), null);
  }
  assert.equal(presentation.v2CourseResourceHref('https://example.test/resource', context), 'https://example.test/resource');
});
function harness() {
  const state = { template: true, batch: false, role: 'admin', calls: [], authCalls: 0, result: content(), fault: null };
  const api = load('src/app/api/admin/v2/reading-preview/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => ({ body, ...options }) } },
    // The real shared reader, with Notion itself replaced and no caching.
    '@/lib/server/notionPages': load('src/lib/server/notionPages.ts', {
      'server-only': {}, 'next/cache': { unstable_cache: fn => fn },
      'notion-client': { NotionAPI: class {
        constructor(options) { state.calls.push(['client', options]); }
        async getPage(...args) { state.calls.push(['page', ...args]); if (state.fault === 'provider') throw Error('private diagnostic'); if (state.fault === 'missing') throw Error(`Notion page not found "${args[0]}"`); return state.result; }
      } },
      '@/lib/notionRecordMap': load('src/lib/notionRecordMap.ts'), '@/lib/v2ReadingPreview': helpers,
    }),
    '@/lib/server/portalAuthorization': { getPortalIdentity: async () => {
      state.authCalls++; if (state.fault === 'auth') throw Error('private diagnostic');
      return state.role ? { id: 'synthetic', role: state.role } : null;
    } },
    '@/lib/server/v2TemplateFeature': { isV2TemplateAuthoringEnabled: () => state.template },
    '@/lib/server/v2BatchFeature': { isV2BatchAuthoringEnabled: () => state.batch },
    '@/lib/v2ReadingPreview': helpers,
  });
  return { state, get: (query = `pageId=${pageId}`) => api.GET({ nextUrl: new URL(`https://example.test/api?${query}`) }) };
}

test('reading URLs accept only unambiguous HTTPS Notion page references', () => {
  for (const url of [`https://notion.so/${pageId}`, `https://docs.notion.site/Reading-${pageId.toUpperCase()}?pvs=4`, `https://www.notion.so/${uuid}`]) {
    assert.equal(helpers.v2ReadingPageId(url), pageId);
  }
  for (const url of ['', pageId, `http://notion.so/${pageId}`, `https://notion.so.evil.test/${pageId}`,
    `https://evil.test/${pageId}`, `https://user:password@notion.so/${pageId}`, `https://notion.so:8443/${pageId}`,
    `https://notion.so/${pageId}/${pageId}`, `https://notion.so/ebd///${pageId}`, `https://notion.so/other/ebd/${pageId}`, 'https://notion.so/no-page-id', `<iframe src="https://notion.so/${pageId}">`]) {
    assert.equal(helpers.v2ReadingPageId(url), null, url);
  }
});
test('missing, mismatched, deleted and empty pages cannot pass content validation', () => {
  assert.equal(helpers.hasV2ReadingContent(content(), pageId), true);
  for (const value of [null, [], {}, { block: [] }, { block: {} }]) assert.equal(helpers.hasV2ReadingContent(value, pageId), false);
  for (const patch of [{ alive: false }, { id: paragraph }, { type: 'text' }, { content: [] }, { content: ['missing'] }]) {
    const value = content(); Object.assign(value.block[uuid].value, patch);
    assert.equal(helpers.hasV2ReadingContent(value, pageId), false);
  }
  const deleted = content(); deleted.block[paragraph].value.alive = false;
  assert.equal(helpers.hasV2ReadingContent(deleted, pageId), false);
  for (const value of [{}, { type: 'text' }, { type: 'text', properties: { title: [['   ']] } },
    { type: 'column', content: [paragraph] }]) {
    const empty = content(); empty.block[paragraph].value = value;
    assert.equal(helpers.hasV2ReadingContent(empty, pageId), false);
  }
  const nested = content(); nested.block.container = { value: { type: 'column', content: [paragraph] } };
  nested.block[uuid].value.content = ['container']; assert.equal(helpers.hasV2ReadingContent(nested, pageId), true);
});
test('disabled authoring and unauthorized identities never reach the Notion provider', async () => {
  for (const [patch, expected] of [[{ template: false, batch: false }, 404], [{ role: null }, 401], [{ role: 'student' }, 403]]) {
    const h = harness(); Object.assign(h.state, patch);
    assert.equal((await h.get()).status, expected); assert.equal(h.state.calls.length, 0);
    if (expected === 404) assert.equal(h.state.authCalls, 0);
  }
});
test('preview rejects duplicate parameters, extra identity/token/URL arguments and invalid IDs', async () => {
  const h = harness();
  for (const query of ['', 'pageId=bad', `pageId=${uuid}`, `pageId=${pageId}&pageId=${pageId}`,
    `pageId=${pageId}&token=secret`, `pageId=${pageId}&role=admin`, `pageId=${pageId}&url=https://example.test`]) {
    assert.equal((await h.get(query)).status, 400);
  }
  assert.equal(h.state.calls.length, 0);
});
test('active Admin can preview from either enabled authoring surface without a write dependency', async () => {
  for (const template of [true, false]) {
    const h = harness(); h.state.template = template; h.state.batch = !template;
    const response = await h.get(); assert.equal(response.status, 200); assert.deepEqual(JSON.parse(JSON.stringify(response.body)), h.state.result);
    assert.equal(response.headers['Cache-Control'], 'private, no-store'); assert.equal(response.headers.Vary, 'Cookie');
    assert.deepEqual(JSON.parse(JSON.stringify(h.state.calls)), [
      ['client', { ofetchOptions: { timeout: 10000, retry: 1, headers: { 'user-agent': 'Mozilla/5.0 (compatible; AceClubReader/1.0)' } } }],
      ['page', pageId, { fetchRelationPages: false, throwOnCollectionErrors: false }],
    ]);
    await h.get(); assert.equal(h.state.authCalls, 2); assert.equal(h.state.calls.length, 4);
  }
});
test('empty content and provider/auth faults fail privately and can be retried', async () => {
  const h = harness(); h.state.result = { block: {} }; assert.equal((await h.get()).status, 422);
  for (const fault of ['provider', 'auth']) {
    h.state.fault = fault; const result = await h.get(); assert.equal(result.status, 502);
    assert.doesNotMatch(JSON.stringify(result.body), /private diagnostic/);
    assert.equal(result.headers['Cache-Control'], 'private, no-store');
  }
  h.state.fault = null; h.state.result = content(); assert.equal((await h.get()).status, 200);
});
test('a page Notion does not return publicly is reported as not published, not as a Notion outage', async () => {
  const h = harness(); h.state.fault = 'missing'; assert.equal((await h.get()).status, 422);
});

 test('legacy Notion embed references expose only a candidate ID while keeping provider validation mandatory',()=>{
  for(const source of [`https://notion.so/ebd/${pageId}`,`https://example.notion.site/ebd//${pageId}`])assert.equal(helpers.v2ReadingPageId(source),pageId);
  for(const source of [`https://notion.so.evil.test/ebd/${pageId}`,`https://notion.so/ebd///${pageId}`,`https://notion.so/ebd/${pageId}/other`])assert.equal(helpers.v2ReadingPageId(source),null);
  assert.equal(helpers.hasV2ReadingContent({},pageId),false);
 });

test('Notion links from the app map to the public site for the embed and the new tab', async () => {
  const { v2NotionPublicLinks, v2ReadingPageId } = await import('../src/lib/v2ReadingPreview.ts');
  const id = '3694e51784b8801ca367c2dbe014048f';
  assert.equal(v2ReadingPageId(`https://app.notion.com/p/RC-Inference-Questions-${id}?source=copy_link`), id);
  assert.deepEqual(v2NotionPublicLinks(`https://app.notion.com/p/RC-Inference-Questions-${id}?source=copy_link`),
    { embed: `https://nebula-darkness-356.notion.site/ebd//${id}`, page: `https://nebula-darkness-356.notion.site/${id}` });
  assert.deepEqual(v2NotionPublicLinks(`https://www.notion.so/team/Page-${id}`).page, `https://nebula-darkness-356.notion.site/${id}`);
  assert.deepEqual(v2NotionPublicLinks(`https://other.notion.site/ebd//${id}`), { embed: `https://other.notion.site/ebd//${id}`, page: `https://other.notion.site/${id}` });
  assert.equal(v2NotionPublicLinks(`https://notion.example.com/p/${id}`), null);
  assert.equal(v2NotionPublicLinks('https://example.com/reading'), null);
});
