import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { createFixtureApp, repo, sources } from './fixture-app.mjs';
import { initialState, products, respond, id, publicationProposal } from './fixtures.mjs';
import { readingId, secondReadingId, readingRecord } from './reading-fixtures.mjs';

const require = createRequire(import.meta.url);
const modulePath = process.env.PLAYWRIGHT_MODULE || require.resolve('playwright-core');
const playwright = await import(pathToFileURL(modulePath));
const { chromium } = playwright.default ?? playwright;
const output = path.resolve(process.env.V2_BROWSER_OUTPUT || path.join(tmpdir(), 'ace-v2-browser-results'));
await mkdir(output, { recursive: true });
let state = initialState();
const backend = createServer(async (request, response) => {
  try {
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.host, `127.0.0.1:${backend.address().port}`);
    let body = '';
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 200_000) throw new Error('Fixture input too large');
    }
    const result = await respond(state, request.url.slice(1), JSON.parse(body));
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(result));
  } catch {
    response.writeHead(500);
    response.end('Synthetic fixture failure');
  }
});
await new Promise((resolve) => backend.listen(0, '127.0.0.1', resolve));
const root = await createFixtureApp(backend.address().port);
const reservation = createServer();
await new Promise((resolve) => reservation.listen(0, '127.0.0.1', resolve));
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const env = { PATH: process.env.PATH, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' };
const log = createWriteStream(path.join(output, 'fixture-server.log'));
const next = path.join(repo, 'node_modules/next/dist/bin/next');
let server;
let browser;
const results = [];
const blocked = [];
const browserErrors = [];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, timeout = 10000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try { return await check(); } catch (error) { last = error; }
    await wait(75);
  } while (Date.now() < deadline);
  throw last;
}
async function visible(locator) { await locator.waitFor({ state: 'visible', timeout: 10000 }); }
async function text(page, value) { await visible(page.getByText(value, { exact: false }).first()); }
async function noOverflow(page) {
  const sizes = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth, viewport: innerWidth,
  }));
  assert.ok(sizes.content <= sizes.viewport + 1, JSON.stringify(sizes));
}
async function screenshot(page, name) {
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
}
async function expand(page,label) { const summary=page.locator('summary').filter({hasText:label}).first(); if(await summary.count() && !await summary.evaluate(el=>el.parentElement.open)) await summary.click(); }
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function dialog(page, trigger, accept = false) {
  const seen = page.waitForEvent('dialog', { timeout: 2500 });
  const action = trigger().then(() => null, (error) => error);
  const prompt = await seen;
  const type = prompt.type();
  if (accept) await prompt.accept(); else await prompt.dismiss();
  const error = await action;
  if (error) throw error;
  return type;
}
async function test(name, run, viewport = { width: 1440, height: 1000 }) {
  if (process.env.V2_BROWSER_CASE && !name.includes(process.env.V2_BROWSER_CASE)) return;
  state = initialState();
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    blocked.push(url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => browserErrors.push({ test: name, message: error.message }));
  try {
    await run(page);
    results.push({ name, status: 'passed' });
    console.info(`PASS ${name}`);
  } catch (error) {
    results.push({ name, status: 'failed', error: error.message });
    console.error(`FAIL ${name}: ${error.message}`);
    await screenshot(page, `failure-${name.replace(/[^a-z0-9]+/gi, '-')}`).catch(() => {});
  } finally {
    await context.close();
  }
}
async function openBatch(page) {
  await page.goto(`${origin}/admin/v2/batches`);
  await button(page, 'Synthetic batch · Full Course · revision 1').click();
}
async function runTests() {
  await test('Offering publication review lists exact batches and preserves stale and interrupted confirmations', async (page) => {
    state.drafts.push({ ...structuredClone(state.drafts[0]), id: id(11), templateId: id(2), productCode: 'quant', title: 'Synthetic Quant batch' });
    await page.goto(`${origin}/admin/v2/batches`);
    const scope = page.getByRole('region', { name: 'Publish across offerings', exact: true });
    await scope.getByRole('checkbox', { name: 'Full Course', exact: true }).check();
    await scope.getByRole('checkbox', { name: 'Quant', exact: true }).check();
    await button(scope, 'Review affected batches').click();
    await text(scope, 'Publish 2 batches'); await text(scope, 'Synthetic Quant batch');
    assert.equal(state.publications.length, 0);
    state.drafts[1].revision++;
    await button(scope, 'Confirm publish for all listed batches').click();
    await text(scope, 'The publication scope changed.');
    assert.equal(state.publications.length, 0);
    await button(scope, 'Cancel scope review').click();
    await button(scope, 'Review affected batches').click();
    state.faults.savePublicationScope = { interruptAfterSave: true };
    await button(scope, 'Confirm publish for all listed batches').click();
    await text(scope, 'Confirmation was interrupted.');
    await button(scope, 'Confirm publish for all listed batches').click();
    await text(scope, '2 batches published · previous confirmation recovered.');
    assert.equal(state.publications.length, 2);
    const calls = state.calls.filter((call) => call.method === 'savePublicationScope');
    assert.deepEqual(calls[1].args, calls[2].args);
    await noOverflow(page);
  }, { width: 390, height: 844 });
  await test('Batch calendar selects an IST date without saving and restores keyboard focus', async (page) => {
    await openBatch(page);
    const calendar = button(page, 'Open calendar for Date');
    await calendar.focus(); await page.keyboard.press('Enter');
    const modal = page.getByRole('dialog');
    await visible(modal);
    await visible(modal.getByRole('grid', { name: 'November 2026', exact: true }));
    await text(modal, 'Synthetic live lesson');
    await button(modal, 'Go to the Next Month').click();
    await visible(modal.getByRole('grid', { name: 'December 2026', exact: true }));
    await button(modal, 'Go to the Previous Month').click();
    await modal.getByRole('button', { name: 'Tuesday, 3 November 2026', exact: true }).click();
    assert.equal(await page.getByLabel('Date', { exact: true }).inputValue(), '2026-11-02');
    await button(modal, 'Use this date').click();
    assert.equal(await page.getByLabel('Date', { exact: true }).inputValue(), '2026-11-03');
    assert.equal(await modal.isVisible(), false);
    assert.equal(await calendar.evaluate((element) => element === document.activeElement), true);
    assert.equal(state.calls.some((call) => /^(save|set|log)/.test(call.method)), false);
    await calendar.click(); await page.keyboard.press('Escape');
    assert.equal(await modal.isVisible(), false);
    await button(page, 'Review course and schedule').click();
    await text(page, '3 Nov 2026');
    assert.equal(state.drafts[0].events[0].localDate, '2026-11-02');
    await noOverflow(page);
  }, { width: 390, height: 844 });

  await test('Full session preview matches four-stage order and never writes progress or publication', async (page) => {
    const requests = [];
    await mockReading(page, (route) => { requests.push(route.request().url()); return route.fulfill({ json: readingRecord() }); });
    await page.route('https://www.youtube-nocookie.com/embed/abcdefghijk', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic video player</p>' }));
    state.drafts[0].sessions = [{ key: id(910), title: 'Complete session preview', section: 'quant', content: {
      preSessionReads: [{ key: id(911), title: 'Before class title', url: `https://notion.so/${readingId}` }],
      recordings: [{ key: id(912), title: 'Shared recording title', url: 'https://www.youtube.com/watch?v=abcdefghijk' }],
      postSessionReads: [{ key: id(913), title: 'After class title', url: `https://notion.so/${readingId}` }],
      materials: [{ key: id(914), title: 'Practice worksheet title', url: 'https://example.test/worksheet.pdf' }],
    } }];
    await page.goto(`${origin}/admin/v2/batches`); await button(page, 'Preview publication').click();
    const session = page.getByRole('article', { name: 'Session content: Complete session preview' });
    await visible(session);
    assert.deepEqual(await session.locator('h4 > span').allTextContents(), ['Pre-class read', 'Recording', 'Post-class read', 'Worksheet']);
    assert.equal(requests.length, 0);
    assert.equal(await session.locator('iframe').count(), 0);
    // Notion readings open their public page in a new tab instead of an embed that browsers often block.
    const notionRead = session.getByRole('link', { name: /^Read .+ in a new tab$/ }).first();
    assert.match(await notionRead.getAttribute('href'), /^https:\/\/nebula-darkness-356\.notion\.site\/[a-f0-9]{32}$/);
    assert.equal(await notionRead.getAttribute('target'), '_blank'); assert.equal(await notionRead.textContent(), 'Read ↗');
    assert.equal(await session.getByRole('button', { name: 'Read here', exact: true }).count(), 0);
    await button(session, 'Watch here').click();
    assert.equal(await session.locator('iframe').getAttribute('src'), 'https://www.youtube-nocookie.com/embed/abcdefghijk');
    // Only one resource stays open: opening the recording closed the reading.
    assert.equal(await session.locator('.custom-notion').count(), 0);
    assert.equal(await session.getByRole('button', { name: 'Close resource', exact: true }).count(), 1);
    assert.equal(await session.getByRole('link', { name: 'Open Practice worksheet title in a new tab' }).getAttribute('href'), 'https://example.test/worksheet.pdf');
    assert.equal(state.calls.some((call) => /^(save|set|log)/.test(call.method)), false);
    assert.equal(state.publications.length, 0);
    await noOverflow(page); await screenshot(page, 'full-session-preview-mobile');
  }, { width: 390, height: 844 });
  async function openReadingEditor(page) {
    state.templates = [];
    await page.goto(`${origin}/admin/v2/templates`);
    await button(page, 'Quant').click();
    await page.locator('#template-title').fill('Reading preview course');
    await button(page, 'Add course session').click();
    await page.getByLabel('Session title', { exact: true }).fill('Quant fundamentals');
    for (const label of ['Pre-class read', 'Post-class read']) {
      await expand(page, label+' (');
      await button(page, `Add ${label.toLowerCase()} item`).click();
      const group = page.getByRole('group', { name: `${label} (1)`, exact: true });
      await group.getByLabel('Title', { exact: true }).fill(`${label} draft title`);
      await group.getByLabel('HTTPS link').fill(`https://notion.so/${readingId}`);
    }
  }
  async function mockReading(page, respond) {
    await page.route('**/api/admin/v2/reading-preview?*', (route) => respond(route));
    await page.route('**/*reading-fixture-image.svg*', (route) => route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80"><rect width="240" height="80" fill="#19665a"/><text x="20" y="45" fill="white">Synthetic diagram</text></svg>' }));
  }
  await test('Reading preview renders draft title, rich content and placement without saving on mobile', async (page) => {
    const requests = [];
    await mockReading(page, (route) => { requests.push(route.request().url()); return route.fulfill({ json: readingRecord() }); });
    await openReadingEditor(page);
    assert.equal(requests.length, 0);
    await button(page, 'Preview pre-read 1').focus(); await page.keyboard.press('Enter');
    const before = page.getByRole('group', { name: 'Pre-class read (1)', exact: true }).getByRole('region', { name: 'Draft reading preview' });
    await text(before, 'Pre-class read draft title');
    await text(before, 'Before session: Quant fundamentals · Item 1');
    await visible(before.locator('.notion b').filter({ hasText: 'Bold content' }));
    assert.equal(await before.getByRole('link', { name: 'Reference link' }).getAttribute('href'), 'https://example.test/reading-reference');
    await until(async () => assert.equal(await before.locator('.notion img').first().evaluate((img) => img.complete && img.naturalWidth > 0), true));
    await button(page, 'Preview post-read 1').click();
    const after = page.getByRole('group', { name: 'Post-class read (1)', exact: true }).getByRole('region', { name: 'Draft reading preview' });
    await text(after, 'After session: Quant fundamentals · Item 1'); await text(after, 'Synthetic reading body');
    assert.equal(requests.length, 2); assert.equal(state.templates.length, 0); assert.equal(state.publications.length, 0);
    assert.equal(state.calls.some((call) => /^(save|set|log)/.test(call.method)), false);
    await noOverflow(page); await screenshot(page, 'reading-preview-mobile');
  }, { width: 390, height: 844 });
  await test('Reading preview replaces changed sources and never shows stale content after failure', async (page) => {
    let release;
    await mockReading(page, async (route) => {
      const requested = new URL(route.request().url()).searchParams.get('pageId');
      if (requested === secondReadingId) { await new Promise((resolve) => { release = resolve; }); return route.fulfill({ status: 502, json: { error: 'Unavailable' } }).catch(() => {}); }
      return route.fulfill({ json: readingRecord() });
    });
    await openReadingEditor(page); await button(page, 'Preview pre-read 1').click();
    await text(page, 'Synthetic reading body');
    const group = page.getByRole('group', { name: 'Pre-class read (1)', exact: true });
    await group.getByLabel('Title', { exact: true }).fill('Edited title');
    await visible(group.getByRole('heading', { name: 'Edited title', exact: true }));
    await group.getByLabel('HTTPS link').fill(`https://notion.so/${secondReadingId}`);
    await text(group, 'Loading pre-read');
    assert.equal(await group.getByText('Synthetic reading body', { exact: false }).count(), 0);
    await page.route('https://nebula-darkness-356.notion.site/ebd/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Public embed</p>' }));
    await until(() => assert.equal(typeof release, 'function')); release();
    // A failed inline read of a Notion app link falls back to the page's public embed, never to the earlier page.
    await text(group, 'If the page below doesn’t load, open it in a new tab.');
    assert.equal(await group.locator('iframe').getAttribute('src'), `https://nebula-darkness-356.notion.site/ebd//${secondReadingId}`);
    assert.equal(await group.getByRole('link', { name: 'Open in a new tab', exact: true }).getAttribute('href'), `https://nebula-darkness-356.notion.site/${secondReadingId}`);
    assert.equal(await group.locator('.custom-notion').count(), 0);
    await group.getByLabel('HTTPS link').fill(`https://notion.so/${readingId}`);
    await text(group, 'Synthetic reading body');
    assert.equal(state.templates.length, 0);
  });
  await test('Reading preview reports empty and unsupported sources and retries a failed fetch', async (page) => {
    let calls = 0;
    await mockReading(page, (route) => {
      calls++;
      const empty = readingRecord();
      for (const entry of Object.values(empty.block)) if (entry.value.type !== 'page') {
        entry.value = { type: 'text', properties: { title: [['   ']] } };
      }
      return route.fulfill({ json: calls === 1 ? empty : readingRecord() });
    });
    await openReadingEditor(page); await button(page, 'Preview pre-read 1').click();
    await text(page, "We couldn't load this pre-read");
    await button(page, 'Retry pre-read').click(); await text(page, 'Synthetic reading body');
    const group = page.getByRole('group', { name: 'Pre-class read (1)', exact: true });
    await group.getByLabel('HTTPS link').fill('https://example.test/unsupported');
    await text(group, 'This source has not been previewed.');
    assert.equal(await group.locator('.custom-notion').count(), 0); assert.equal(calls, 2);
    await group.getByLabel('Title', { exact: true }).fill('');
    await text(group, 'Add the student-facing title'); assert.equal(calls, 2);
    assert.equal(state.templates.length, 0);
  });
  await test('Reading preview shared renderer keeps Student requests on the material-authorized endpoint', async (page) => {
    let studentCalls = 0, adminCalls = 0;
    await mockReading(page, (route) => { adminCalls++; return route.fulfill({ status: 403, json: {} }); });
    await page.route('**/api/notion?*', (route) => { studentCalls++; return route.fulfill({ json: readingRecord() }); });
    await page.goto(`${origin}/reading-fixture`); await text(page, 'Synthetic reading body');
    assert.equal(studentCalls, 1); assert.equal(adminCalls, 0);
    await visible(page.locator('.notion b').filter({ hasText: 'Bold content' }));
  });
  await test('V2 legacy embed references prefer the authorized reader and retain a visible source fallback', async (page) => {
    let status = 200, sourceRequests = 0, apiRequests = 0;
    await page.route('**/api/v2/course-reading?*', (route) => { apiRequests++; return route.fulfill({ status, json: status === 200 ? readingRecord() : {} }); });
    await page.route('**/api/admin/v2/reading-preview?*', (route) => { apiRequests++; return route.fulfill({ status, json: status === 200 ? readingRecord() : {} }); });
    await page.route('https://example.notion.site/ebd/**', (route) => { sourceRequests++; return route.fulfill({ contentType: 'text/html', body: '<p>Synthetic original reading</p>' }); });
    await page.route('**/*reading-fixture-image.svg*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" />' }));
    await page.goto(`${origin}/reading-v2-student-fixture`); await text(page, 'Synthetic reading body');
    assert.equal(apiRequests, 1); assert.equal(sourceRequests, 0); assert.equal(await page.locator('iframe').count(), 0);
    status = 502;
    for (const mode of ['student','admin-preview']) {
      await page.goto(`${origin}/reading-v2-${mode}-fixture`);
      await text(page, 'If the page below doesn’t load, open it in a new tab.');
      const opener = page.getByRole('link', { name: 'Open in a new tab', exact: true }); await visible(opener);
      assert.equal(await opener.getAttribute('href'), `https://example.notion.site/${readingId}`); assert.equal(await opener.getAttribute('target'), '_blank');
      const frame = page.locator('iframe'); await visible(frame);
      assert.equal(await frame.getAttribute('src'), `https://example.notion.site/ebd//${readingId}`);
      assert.equal(await frame.getAttribute('title'), 'Exact embedded reading title');
      await visible(page.frameLocator('iframe').getByText('Synthetic original reading'));
    }
    assert.equal(sourceRequests, 2);
    status = 403;
    await page.goto(`${origin}/reading-v2-student-fixture`); await text(page, "We couldn't load this pre-read");
    assert.equal(await page.locator('iframe').count(), 0); assert.equal(sourceRequests, 2);
  });
  await test('Reading preview uses the reviewed batch revision and preserves reading order', async (page) => {
    await mockReading(page, (route) => route.fulfill({ json: readingRecord() }));
    const source = state.templates[1];
    source.document.durationDays = null; source.document.events = [];
    source.document.sessions = [{ key: id(900), title: 'Ordered reading session', section: 'quant', content: {
      materials: [], recordings: [], postSessionReads: [], preSessionReads: [
        { key: id(901), title: 'First reading', url: `https://notion.so/${readingId}` },
        { key: id(902), title: 'Second reading', url: `https://notion.so/${readingId}` },
      ],
    } }];
    state.templates = [source]; state.drafts = [];
    await page.goto(`${origin}/admin/v2/batches`); await button(page, 'New batch draft').click();
    await page.getByLabel('Batch title', { exact: true }).fill('Reading batch');
    await button(page, 'Review course and schedule').click(); await button(page, 'Confirm and save draft').click();
    await text(page, 'Draft revision 1 saved.');
    await expand(page,'Edit this batch');await expand(page,'Pre-class read (');
    await button(page, 'Move pre-class read item 2 up').click();
    await button(page, 'Preview pre-read 1').click();
    let preview = page.getByRole('region', { name: 'Draft reading preview' });
    await visible(preview.getByRole('heading', { name: 'Second reading', exact: true }));
    await text(preview, 'Item 1'); await text(preview, 'Synthetic reading body');
    await button(page, 'Review course and schedule').click(); await button(page, 'Confirm and save draft').click();
    await text(page, 'Draft revision 2 saved.');
    const saved = structuredClone(state.drafts[0]);
    await button(page, 'Preview publication').click();
    const review = page.getByRole('region', { name: 'Review batch publication', exact: true });
    preview = review.getByRole('article', { name: 'Session content: Ordered reading session' });
    await visible(preview.getByRole('heading', { name: 'Second reading', exact: true }));
    assert.deepEqual(await preview.locator('h5').allTextContents(), ['Second reading', 'First reading']);
    assert.equal(await preview.getByRole('link', { name: /^Read .+ in a new tab$/ }).count(), 2);
    assert.deepEqual(state.drafts[0], saved); assert.equal(state.publications.length, 0);
    await screenshot(page, 'reading-publication-preview');
  });
  await test('Enrolled schedule renders published live times and undated outlines on mobile', async (page) => {
    const published = publicationProposal({ batchId: state.drafts[0].id, expectedRevision: 0, action: 'publish' }, state).document;
    state.studentSchedules = [published];
    await page.goto(`${origin}/schedule/v2`);
    await text(page, 'Enrolled batch schedules');
    await text(page, published.title);
    await text(page, 'Self-paced · no scheduled date');
    await text(page, 'IST');
    assert.equal(await page.getByRole('link', { name: /Join/ }).count(), 0);
    await noOverflow(page);
    await screenshot(page, 'enrolled-schedule-mobile');
  }, { width: 390, height: 844 });
  await test('Enrolled schedule distinguishes empty and failed reads', async (page) => {
    await page.goto(`${origin}/schedule/v2`);
    await text(page, 'No published batch schedules yet');
    state.readError = true;
    await page.reload();
    await text(page, 'Schedule could not be loaded');
    assert.equal(await page.getByText('No published batch schedules yet').count(), 0);
    state.readError = false;
    await page.getByRole('link', { name: 'Retry', exact: true }).click();
    await text(page, 'No published batch schedules yet');
  });
  await test('Enrollment review confirms by keyboard and removes on mobile', async (page) => {
    await page.goto(`${origin}/admin/v2/batches/${state.drafts[0].id}/students`);
    await button(page, 'Enroll Synthetic Student').click();
    assert.equal(state.enrollmentOptions[0].active, false);
    await text(page, 'Enroll Synthetic Student?');
    await button(page, 'Confirm enrollment').focus();
    await page.keyboard.press('Enter');
    await text(page, 'Student enrolled in this batch.');
    assert.equal(state.enrollmentOptions[0].active, true);
    await button(page, 'Remove Synthetic Student').click();
    await button(page, 'Confirm removal').click();
    await text(page, 'Student removed from this batch.');
    assert.equal(state.enrollmentOptions[0].active, false);
    await noOverflow(page);
  }, { width: 390, height: 844 });
  await test('Interrupted enrollment reloads committed state without repeating a stale confirmation', async (page) => {
    await page.goto(`${origin}/admin/v2/batches/${state.drafts[0].id}/students`);
    await button(page, 'Enroll Synthetic Student').click();
    state.faults.setV2Enrollment = { interruptAfterSave: true };
    await button(page, 'Confirm enrollment').click();
    await text(page, 'Confirmation was interrupted.');
    assert.equal(state.enrollmentOptions[0].active, true);
    assert.equal(await button(page, 'Confirm enrollment').isDisabled(), true);
    await dialog(page, () => button(page, 'Reload student list').click(), true);
    await visible(button(page, 'Remove Synthetic Student'));
    assert.equal(state.calls.filter((call) => call.method === 'setV2Enrollment').length, 1);
  });

  await test('Admin sets the live seats for a batch and cannot go below seats taken', async (page) => {
    const draft = state.drafts[0];
    state.publications = [{ ...publicationProposal({ batchId: draft.id, action: 'publish', expectedRevision: 0 }, state).document, liveRegistrationLimit: 8 }];
    state.liveRegistrations = [{ studentId: 'seat-holder', name: 'Seat holder', active: true, eligible: true, revision: 1 }, { studentId: 'seat-holder-2', name: 'Seat holder 2', active: true, eligible: true, revision: 1 }];
    await page.goto(`${origin}/admin/v2/batches/${draft.id}/students`);
    const field = page.getByLabel('Seats in this batch', { exact: true });
    assert.equal(await field.inputValue(), '8'); await text(page, '2 taken.');
    await field.fill('12'); await button(page, 'Save').click();
    await text(page, 'Saved. This batch now has 12 live seats.'); assert.equal(state.seatLimits[draft.id], 12);
    await field.fill('1'); await field.press('Enter');
    await text(page, '2 live seats are already taken or being paid for, so the limit must be at least 2.'); assert.equal(state.seatLimits[draft.id], 12);
    await page.reload(); assert.equal(await page.getByLabel('Seats in this batch', { exact: true }).inputValue(), '12');
    await noOverflow(page);
  });
  await test('Empty screens and recoverable list errors', async (page) => {
    state.templates = [];
    state.drafts = [];
    await page.goto(`${origin}/admin/v2/templates`);
    await text(page, 'No templates have been created.');
    await page.getByRole('link', { name: 'Manage batch drafts' }).click();
    await text(page, 'No batch drafts have been saved.');
    assert.equal(await button(page, 'New batch draft').isDisabled(), true);
    state.readError = true;
    await page.reload();
    await text(page, 'Batch drafts could not be loaded.');
    state.readError = false;
    await page.getByRole('link', { name: 'Retry loading drafts' }).click();
    await text(page, 'No batch drafts have been saved.');
  });
  await test('Four product forms, keyboard save and native validation', async (page) => {
    state.templates = [];
    await page.goto(`${origin}/admin/v2/templates`);
    for (const [code, product] of Object.entries(products)) {
      await expand(page,'Choose a course template');
      await button(page, product.label).click();
      await button(page, 'Save draft').click();
      assert.equal(await page.locator('#template-title').evaluate((el) => el.validity.valueMissing), true);
      await page.getByLabel('Title', { exact: true }).fill(`Browser ${code}`);
      assert.equal(await page.getByLabel('Live schedule span in days (optional without live classes)').inputValue(), product.days === null ? '' : String(product.days));
      await page.locator('#template-duration').fill('56');
      await expand(page,'Optional live-class plan');await button(page, 'Add live class').click();
      const live = page.getByRole('group', { name: 'Live class 1', exact: true });
      await visible(live.getByRole('combobox'));
      assert.deepEqual(await live.getByRole('combobox').locator('option').evaluateAll((els) => els.map((el) => el.value)), product.sections);
      await live.getByLabel('Title', { exact: true }).fill('Synthetic live lesson');
      await button(page, 'Add course session').click();
      assert.equal(await page.getByRole('group', { name: 'Course session 1', exact: true }).getByLabel('Local start time').count(), 0);
      await page.getByLabel('Session title', {exact:true}).fill('Complete course session');
      await button(page, 'Save draft').focus();
      await page.keyboard.press('Enter');
      await text(page, 'Draft revision 1 saved.');
      assert.equal(state.templates.find((t) => t.productCode === code).document.events.length, 1);
    }
    await screenshot(page, 'templates-desktop');
  });
  await test('Complete individual content saves without a live schedule and survives reload', async (page) => {
    state.templates = [];
    await page.goto(`${origin}/admin/v2/templates`);
    await button(page, 'Quant').click();
    await page.locator('#template-title').fill('Complete Quant course');
    assert.equal(await page.locator('#template-duration').inputValue(), '');
    await button(page, 'Add course session').click();
    const session = page.getByRole('group', { name: 'Course session 1', exact: true });
    await session.getByLabel('Session title', { exact: true }).fill('Quant fundamentals');
    assert.equal(await session.getByLabel('Local start time').count(), 0);
    for (const label of ['Pre-class read', 'Recording', 'Post-class read', 'Worksheet']) {
      await expand(session, label+' (');
      await button(session, `Add ${label.toLowerCase()} item`).click();
      const group = session.getByRole('group', { name: `${label} (1)`, exact: true });
      await group.getByLabel('Title', { exact: true }).fill(`${label} example`);
      await group.getByLabel('HTTPS link').fill(`https://example.test/${label.toLowerCase().replaceAll(' ', '-')}`);
    }
    await button(page, 'Save draft').click();
    await text(page, 'Draft revision 1 saved.');
    const saved = structuredClone(state.templates[0]);
    assert.equal(saved.document.durationDays, null);
    assert.equal(Object.values(saved.document.sessions[0].content).every((items) => items.length === 1), true);
    await page.reload();
    await button(page, 'Complete Quant course · Quant · revision 1').click();
    assert.equal(await page.getByLabel('HTTPS link').count(), 4);
    assert.equal(await page.getByLabel('Local start time').count(), 0);
    assert.deepEqual(state.templates[0], saved);
    await noOverflow(page);
    await screenshot(page, 'complete-individual-content-mobile');
  }, { width: 390, height: 844 });
  await test('Course content preview, edit and publication are independent of live scheduling', async (page) => {
    const source=state.templates[1];
    source.document.durationDays=null; source.document.events=[];
    source.document.sessions=[{key:id(900),title:'Complete Quant curriculum',section:'quant',content:{
      materials:[{key:id(901),title:'Quant material',url:'https://example.test/private-material'}],
      recordings:[{key:id(902),title:'Quant recording',url:'https://example.test/private-recording'}],
      preSessionReads:[],postSessionReads:[]}}];
    state.templates=[source];state.drafts=[];
    await page.goto(`${origin}/admin/v2/batches`);
    await button(page,'New batch draft').click();
    await page.getByLabel('Batch title',{exact:true}).fill('Complete Quant offering');
    await button(page,'Review course and schedule').click();
    await text(page,'Quant material');await text(page,'Quant recording');
    assert.equal(state.drafts.length,0);
    await button(page,'Confirm and save draft').click();
    await text(page,'Draft revision 1 saved.');
    assert.equal(state.drafts[0].startDate,'');assert.deepEqual(state.drafts[0].events,[]);
    await button(page,'Preview publication').click();
    const publication=page.getByRole('region',{name:'Review batch publication',exact:true});
    await text(publication,'Quant material');await text(publication,'Quant recording');
    await screenshot(page,'complete-course-content-preview-mobile');
    assert.equal(state.publications.length,0);
    await button(page,'Confirm publish').click();
    await text(page,'Publication revision 1 published.');
    assert.doesNotMatch(JSON.stringify(state.publications[0]),/https:|private-|content/);
    await expand(page,'Edit this batch');
    await page.getByLabel('Session title',{exact:true}).fill('Revised Quant curriculum');
    await button(page,'Review course and schedule').click();
    await button(page,'Confirm and save draft').click();
    await text(page,'Draft revision 2 saved.');
    assert.equal(state.publications[0].sessions[0].title,'Complete Quant curriculum');
    await button(page,'Preview publication').click();await text(publication,'Revised Quant curriculum');
    await button(page,'Confirm publish').click();await text(page,'Publication revision 2 published.');
    await expand(page,'More actions');await button(page,'Review unpublish').click();await button(page,'Confirm unpublish').click();
    await text(page,'Publication revision 3 unpublished.');
    await button(page,'Preview publication').click();await button(page,'Confirm publish').click();
    await text(page,'Publication revision 4 published.');
    assert.equal(state.publications[0].sessions[0].title,'Revised Quant curriculum');
    assert.equal(source.document.sessions[0].title,'Complete Quant curriculum');
    await noOverflow(page);await screenshot(page,'complete-course-publication-mobile');
  },{width:390,height:844});

  await test('Template interrupted save, busy state and retry identity', async (page) => {
    await page.goto(`${origin}/admin/v2/templates`);
    await button(page, 'Full Course').click();
    await page.getByLabel('Title', { exact: true }).fill('Retry template');
    state.faults.saveV2TemplateDraft = { delay: 700, interruptAfterSave: true };
    await button(page, 'Save draft').click();
    await visible(button(page, 'Saving…'));
    assert.equal(await page.getByLabel('Title', { exact: true }).isDisabled(), true);
    await text(page, 'Save confirmation was interrupted.');
    await dialog(page, () => page.getByRole('link', { name: 'Manage batch drafts' }).click());
    assert.ok(page.url().endsWith('/templates'));
    await button(page, 'Save draft').click();
    await text(page, 'previous submission recovered');
    const calls = state.calls.filter((call) => call.method === 'saveV2TemplateDraft');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].args[0].requestId, calls[1].args[0].requestId);
    assert.equal(state.templates.filter((t) => t.document.title === 'Retry template').length, 1);
    await page.getByRole('link', { name: 'Manage batch drafts' }).click();
    await text(page, 'V2 batch drafts');
  });
  await test('Batch review, publish, independent edits, unpublish and republish', async (page) => {
    await page.goto(`${origin}/admin/v2/batches`);
    await button(page, 'New batch draft').click();
    await page.getByLabel('Batch title', { exact: true }).fill('Browser lifecycle batch');
    await page.getByLabel('Template start date (only needed for live sessions)', { exact: true }).fill('2026-11-02');
    await button(page, 'Review course and schedule').click();
    await text(page, 'Review: Browser lifecycle batch');
    await page.getByLabel('Batch title', { exact: true }).fill('Browser revised batch');
    assert.equal(await button(page, 'Confirm and save draft').count(), 0);
    await button(page, 'Review course and schedule').click();
    await button(page, 'Confirm and save draft').click();
    await text(page, 'Draft revision 1 saved.');
    const saved = state.drafts.find((b) => b.title === 'Browser revised batch');
    assert.equal(saved.events[0].startsAt, '2026-11-02T12:30:00.000Z');
    const publication = page.getByRole('region', { name: 'Review batch publication', exact: true });
    const item = publication.getByRole('listitem').filter({ has: page.getByText('Browser revised batch', { exact: true }) });
    await item.getByRole('button', { name: 'Preview publication', exact: true }).click();
    await text(page, 'Scope: this batch only · Full Course · quant, verbal, di');
    await text(page, 'After publishing, link each live class to its feedback session');
    assert.equal(state.publications.length, 0);
    await button(page, 'Confirm publish').click();
    await text(page, 'Publication revision 1 published.');
    const completionSetup = page.getByRole('link', { name: 'Set up class completion', exact: true });
    await visible(completionSetup);
    assert.equal(await completionSetup.getAttribute('href'), `/admin/v2/batches/${saved.id}/live?setup=1#class-session-mapping`);
    await page.getByRole('button', { name: /Start time \(IST\)/ }).first().click();
    await page.getByRole('option', { name: '7:00 pm', exact: true }).click();
    await button(page, 'Review course and schedule').click();
    await button(page, 'Confirm and save draft').click();
    await text(page, 'Draft revision 2 saved.');
    assert.equal(state.publications[0].events[0].startsAt, '2026-11-02T12:30:00.000Z');
    assert.equal(state.templates[0].document.events[0].localStartTime, '18:00');
    await item.getByRole('button', { name: 'Preview publication', exact: true }).click();
    await visible(button(page, 'Confirm publish'));
    await text(page, 'even when only a meeting link changed');
    assert.equal(await completionSetup.count(), 0);
    await screenshot(page, 'publication-desktop');
    await button(page, 'Confirm publish').click();
    await text(page, 'Publication revision 2 published.');
    assert.equal(state.publications[0].events[0].startsAt, '2026-11-02T13:30:00.000Z');
    await expand(item,'More actions');
    await item.getByRole('button', { name: 'Review unpublish', exact: true }).click();
    await button(page, 'Confirm unpublish').click();
    await text(page, 'Publication revision 3 unpublished.');
    assert.equal(await completionSetup.count(), 0);
    await item.getByRole('button', { name: 'Preview publication', exact: true }).click();
    await button(page, 'Confirm publish').click();
    await text(page, 'Publication revision 4 published.');
  });
  await test('Batch stale errors and interrupted confirmations preserve review', async (page) => {
    await openBatch(page);
    await page.getByLabel('Batch title', { exact: true }).fill('Changed synthetic batch');
    state.faults.previewV2BatchDraft = { error: 'Synthetic stale draft. Reload the latest draft.' };
    await button(page, 'Review course and schedule').click();
    await text(page, 'Synthetic stale draft.');
    assert.equal(await button(page, 'Confirm and save draft').count(), 0);
    await button(page, 'Review course and schedule').click();
    await text(page, 'Review: Changed synthetic batch');
    state.faults.saveV2BatchDraft = { interruptAfterSave: true };
    await button(page, 'Confirm and save draft').click();
    await text(page, 'Save confirmation was interrupted.');
    await button(page, 'Confirm and save draft').click();
    await text(page, 'previous submission recovered');
    const calls = state.calls.filter((c) => c.method === 'saveV2BatchDraft');
    assert.deepEqual(calls[0].args, calls[1].args);
    assert.equal(state.drafts[0].revision, 2);
  });
  await test('An interrupted publication review cannot be silently replaced', async (page) => {
    await page.goto(`${origin}/admin/v2/batches`);
    await button(page, 'Preview publication').click();
    await visible(button(page, 'Confirm publish'));
    assert.equal(await button(page, 'Preview publication').isDisabled(), true);
    state.faults.saveV2BatchPublication = { interruptAfterSave: true };
    await button(page, 'Confirm publish').click();
    await text(page, 'Confirmation was interrupted.');
    assert.equal(await button(page, 'Preview publication').isDisabled(), true);
    await button(page, 'Confirm publish').click();
    await text(page, 'previous confirmation recovered');
    const saves = state.calls.filter(call => call.method === 'saveV2BatchPublication');
    assert.deepEqual(saves[0].args, saves[1].args);
    assert.equal(state.publications[0].revision, 1);
    await button(page, 'Preview publication').click();
    await button(page, 'Cancel review').click();
    assert.equal(await button(page, 'Preview publication').isDisabled(), false);
  });
  await test('Template event reordering survives recovery and saving without moving an existing batch', async (page) => {
    const previousBatch = structuredClone(state.drafts[0]);
    const initialKeys = state.templates[0].document.events.map(event => event.key);
    await page.goto(`${origin}/admin/v2/templates`);
    await button(page, 'Synthetic Full Course · Full Course · revision 1').click();
    await expand(page,'Optional live-class plan');
    assert.equal(await button(page, 'Move event 1 up').isDisabled(), true);
    assert.equal(await button(page, 'Move event 2 down').isDisabled(), true);
    await button(page, 'Move event 2 up').focus();
    await page.keyboard.press('Enter');
    await dialog(page, () => page.reload(), true);
    await button(page, 'Restore edits').click();
    assert.match(await page.locator('fieldset legend').nth(1).textContent(), /Course session 1/);
    await button(page, 'Save draft').click();
    await text(page, 'Draft revision 2 saved.');
    const saved = state.templates.find(template => template.id === id(1));
    assert.deepEqual(saved.document.events.map(event => event.key), [...initialKeys].reverse());
    assert.deepEqual(state.drafts[0], previousBatch);
    await page.reload();
    assert.equal(await button(page, 'Restore edits').count(), 0);
    await button(page, 'Synthetic Full Course · Full Course · revision 2').click();
    assert.match(await page.locator('fieldset legend').nth(1).textContent(), /Course session 1/);
  });
  await test('Publication review protects meeting-link navigation', async (page) => {
    await page.goto(`${origin}/admin/v2/batches`);
    await button(page, 'Preview publication').click();
    await visible(button(page, 'Confirm publish'));
    await dialog(page, () => page.getByRole('link', { name: 'Private meeting drafts for Synthetic batch' }).click());
    assert.ok(page.url().endsWith('/batches'));
    await visible(button(page, 'Confirm publish'));
    await button(page, 'Cancel review').click();
    await page.getByRole('link', { name: 'Private meeting drafts for Synthetic batch' }).click();
    await page.getByRole('heading', { name: 'Meet links', exact: true }).waitFor();
  });
  await test('Publication stale and interrupted responses keep the confirmation safe', async (page) => {
    await page.goto(`${origin}/admin/v2/batches`);
    await button(page, 'Preview publication').click();
    await visible(button(page, 'Confirm publish'));
    state.faults.saveV2BatchPublication = { error: 'Synthetic stale publication. Reload and preview again.' };
    await button(page, 'Confirm publish').click();
    await text(page, 'Synthetic stale publication.');
    assert.equal(state.publications.length, 0);
    await button(page, 'Cancel review').click();
    await button(page, 'Preview publication').click();
    await visible(button(page, 'Confirm publish'));
    state.faults.saveV2BatchPublication = { interruptAfterSave: true };
    await button(page, 'Confirm publish').click();
    await text(page, 'Confirmation was interrupted.');
    await button(page, 'Confirm publish').click();
    await text(page, 'previous confirmation recovered');
    assert.equal(state.publications.length, 1);
    const calls = state.calls.filter((c) => c.method === 'saveV2BatchPublication');
    assert.deepEqual(calls[1].args, calls[2].args);
  });
  await test('Meeting validation, stale failure, lost confirmation and reload', async (page) => {
    await page.goto(`${origin}/admin/v2/batches/${id(10)}/meeting`);
    const input = page.getByRole('textbox');
    assert.equal(await input.count(), 1);
    await input.fill('https://example.test/unapproved');
    await button(page, 'Save links').click();
    await until(async () => assert.ok((await page.locator('form [role="alert"]').textContent()).length > 0));
    assert.equal(state.calls.filter((c) => c.method === 'saveV2MeetingDraft').length, 0);
    await input.fill('https://meet.google.com/abc-defg-hij');
        state.faults.saveV2MeetingDraft = { error: 'Synthetic stale meeting. Reload the latest draft.' };
    await button(page, 'Save links').click();
    await text(page, 'Synthetic stale meeting.');
    state.faults.saveV2MeetingDraft = { interruptAfterSave: true };
    await button(page, 'Save links').click();
    await text(page, 'Save confirmation was interrupted.');
    await button(page, 'Save links').click();
    await text(page, 'Previous save recovered.');
    const calls = state.calls.filter((c) => c.method === 'saveV2MeetingDraft');
    assert.deepEqual(calls[0].args, calls[2].args);
    await page.reload();
    await until(async () => assert.equal(await page.getByRole('textbox').inputValue(), 'https://meet.google.com/abc-defg-hij'));
    await screenshot(page, 'meeting-desktop');
  });
  await test('Unsaved navigation cancellation, reload and sign-out', async (page) => {
    await openBatch(page);
    await page.getByLabel('Batch title', { exact: true }).fill('Keep these edits');
    await dialog(page, () => page.locator('.sidebar-nav-item').filter({ hasText: 'Dashboard' }).click());
    await dialog(page, () => button(page, 'Sign Out').click());
    await expand(page,'Recovery options');
    await dialog(page, () => button(page, 'Reload latest drafts').click());
    assert.equal(await page.getByLabel('Batch title', { exact: true }).inputValue(), 'Keep these edits');
    await dialog(page, () => page.getByRole('link', { name: 'Manage course templates' }).click());
    assert.ok(page.url().endsWith('/batches'));
    await dialog(page, () => page.locator('.sidebar-nav-item').filter({ hasText: 'Dashboard' }).click(), true);
    await text(page, 'Synthetic Admin dashboard');
    await button(page, 'Sign Out').click();
    await text(page, 'Synthetic sign-out destination');
  });
  await test('Template recovery survives navigation and a lost save confirmation after reload', async (page) => {
    await page.goto(`${origin}/admin/v2/templates`);
    await button(page, 'Full Course').click();
    await page.getByLabel('Title', { exact: true }).fill('Recover this template');
    await dialog(page, () => page.locator('.sidebar-nav-item').filter({ hasText: 'Dashboard' }).click(), true);
    await page.goto(`${origin}/admin/v2/templates`);
    await button(page, 'Restore edits').click();
    assert.equal(await page.getByLabel('Title', { exact: true }).inputValue(), 'Recover this template');
    state.faults.saveV2TemplateDraft = { interruptAfterSave: true };
    await button(page, 'Save draft').click();
    await text(page, 'Save confirmation was interrupted.');
    await dialog(page, () => page.reload(), true);
    await button(page, 'Restore edits').click();
    await button(page, 'Save draft').click();
    await text(page, 'previous submission recovered');
    const calls = state.calls.filter(c => c.method === 'saveV2TemplateDraft');
    assert.deepEqual(calls[0].args, calls[1].args);
    await page.reload();
    assert.equal(await button(page, 'Restore edits').count(), 0);
  });
  await test('Batch recovery preserves the reviewed schedule and exact interrupted request', async (page) => {
    await openBatch(page);
    await page.getByLabel('Batch title', { exact: true }).fill('Recovered batch');
    await button(page, 'Review course and schedule').click();
    state.faults.saveV2BatchDraft = { interruptAfterSave: true };
    await button(page, 'Confirm and save draft').click();
    await text(page, 'Save confirmation was interrupted.');
    await dialog(page, () => page.reload(), true);
    await button(page, 'Restore edits').click();
    await text(page, 'Review: Recovered batch');
    await button(page, 'Confirm and save draft').click();
    await text(page, 'previous submission recovered');
    const calls = state.calls.filter(c => c.method === 'saveV2BatchDraft');
    assert.deepEqual(calls[0].args, calls[1].args);
    assert.equal(state.drafts[0].revision, 2);
  });
  await test('Meeting recovery preserves private links and interrupted request across reload', async (page) => {
    await page.goto(`${origin}/admin/v2/batches/${id(10)}/meeting`);
    await page.getByRole('textbox').fill('https://meet.google.com/abc-defg-hij');
        state.faults.saveV2MeetingDraft = { interruptAfterSave: true };
    await button(page, 'Save links').click();
    await text(page, 'Save confirmation was interrupted.');
    await dialog(page, () => page.reload(), true);
    await button(page, 'Restore edits').click();
    assert.equal(await page.getByRole('textbox').inputValue(), 'https://meet.google.com/abc-defg-hij');
    await button(page, 'Save links').click();
    await text(page, 'Previous save recovered.');
    const calls = state.calls.filter(c => c.method === 'saveV2MeetingDraft');
    assert.deepEqual(calls[0].args, calls[1].args);
    assert.equal(state.publications.length, 0);
  });
  await test('Publication recovery requires another explicit confirmation and retains replay identity', async (page) => {
    await page.goto(`${origin}/admin/v2/batches`);
    await button(page, 'Preview publication').click();
    state.faults.saveV2BatchPublication = { interruptAfterSave: true };
    await button(page, 'Confirm publish').click();
    await text(page, 'Confirmation was interrupted.');
    await dialog(page, () => page.reload(), true);
    assert.equal(await button(page, 'Confirm publish').count(), 0);
    const callsBefore = state.calls.filter(c => c.method === 'saveV2BatchPublication').length;
    await button(page, 'Restore edits').click();
    await visible(button(page, 'Confirm publish'));
    assert.equal(state.calls.filter(c => c.method === 'saveV2BatchPublication').length, callsBefore);
    await button(page, 'Confirm publish').click();
    await text(page, 'previous confirmation recovered');
    const calls = state.calls.filter(c => c.method === 'saveV2BatchPublication');
    assert.deepEqual(calls[0].args, calls[1].args);
    assert.equal(state.publications[0].revision, 1);
  });
  await test('Recovery isolates users, supports discard and clears on sign-out', async (page) => {
    await page.goto(`${origin}/admin/v2/templates`);
    await button(page, 'Full Course').click();
    await page.getByLabel('Title', { exact: true }).fill('Private user A draft');
    state.ownerId = 'synthetic-user-b';
    await dialog(page, () => page.reload(), true);
    assert.equal(await button(page, 'Restore edits').count(), 0);
    state.ownerId = 'synthetic-admin';
    await page.reload();
    await button(page, 'Restore edits').click();
    assert.equal(await page.getByLabel('Title', { exact: true }).inputValue(), 'Private user A draft');
    await dialog(page, () => page.reload(), true);
    await button(page, 'Start fresh').click();
    await button(page, 'Discard edits').click();
    await page.reload();
    assert.equal(await button(page, 'Restore edits').count(), 0);
    await button(page, 'Full Course').click();
    await page.getByLabel('Title', { exact: true }).fill('Clear on sign-out');
    await dialog(page, () => button(page, 'Sign Out').click(), true);
    await text(page, 'Synthetic sign-out destination');
    assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('ace:draft:')).length), 0);
  });
  await test('Unavailable tab storage reports recovery loss while server saving remains usable', async (page) => {
    await page.goto(`${origin}/admin/v2/templates`);
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('Synthetic quota error'); }; });
    await button(page, 'Full Course').click();
    await page.getByLabel('Title', { exact: true }).fill('Storage unavailable');
    await text(page, 'This browser could not keep a recovery copy.');
    await button(page, 'Save draft').click();
    await text(page, 'Draft revision 1 saved.');
  });
  await test('Student worksheet edits survive navigation, stay isolated and save after explicit retry', async (page) => {
    await page.goto(`${origin}/practice/fixture/${id(70)}`);
    const comment = page.getByLabel('Comment for question 1');
    await comment.fill('Recover my reflection');
    // Navigate without blurring first: recovery must be written during input.
    await page.goto(`${origin}/admin`);
    await page.goto(`${origin}/practice/fixture/${id(71)}`);
    assert.equal(await button(page, 'Restore edits').count(), 0);
    assert.equal(await page.getByLabel('Comment for question 1').inputValue(), '');
    state.ownerId = 'synthetic-user-b';
    await page.goto(`${origin}/practice/fixture/${id(70)}`);
    assert.equal(await button(page, 'Restore edits').count(), 0);
    state.ownerId = 'synthetic-admin';
    await page.reload();
    await button(page, 'Restore edits').click();
    assert.equal(await comment.inputValue(), 'Recover my reflection');
    assert.equal(state.calls.filter(c => c.method === 'fixtureSaveQuestion').length, 0);
    await button(page, 'Retry').click();
    await page.reload();
    assert.equal(await comment.inputValue(), 'Recover my reflection');
    assert.equal(await button(page, 'Restore edits').count(), 0);
  });
  await test('Student thrown saves become retryable and partial bulk retries touch failed questions only', async (page) => {
    await page.goto(`${origin}/practice/fixture/${id(70)}`);
    state.faults.fixtureSaveQuestion = { interrupt: true };
    await page.getByLabel('Comment for question 1').fill('Transport failure');
    await page.getByRole('heading', { name: 'Synthetic worksheet' }).click();
    await text(page, 'Could not save. Retry this question.');
    await button(page, 'Retry').click();
    await until(async () => assert.equal(await button(page, 'Retry').count(), 0));
    await page.getByLabel('Select all', { exact: true }).check();
    await button(page, 'Mark selected Done').click();
    state.faults.fixtureSaveQuestion = { interrupt: true };
    await button(page, 'Confirm').click();
    await text(page, '1 saved. Questions 1 could not be saved');
    const before = state.calls.filter(c => c.method === 'fixtureSaveQuestion').length;
    await button(page, 'Retry failed only').click();
    await text(page, '1 question saved.');
    assert.equal(state.calls.filter(c => c.method === 'fixtureSaveQuestion').length, before + 1);
    await page.reload();
    assert.equal(await page.getByRole('button', { name: 'Done', exact: true }).evaluateAll(els => els.every(el => el.getAttribute('aria-pressed') === 'true')), true);
  });
  await test('Student recovery preserves newer server edits and ignores removed questions', async (page) => {
    await page.goto(`${origin}/practice/fixture/${id(70)}`);
    await page.getByLabel('Comment for question 1').fill('Old unsaved reflection');
    await page.goto(`${origin}/admin`);
    const server = state.worksheets[`synthetic-admin:${id(70)}`].questions[0];
    server.comment = 'Newer saved reflection'; server.updated_at = '2026-10-25T00:00:00.000Z';
    await page.goto(`${origin}/practice/fixture/${id(70)}`);
    await button(page, 'Restore edits').click();
    await text(page, '1 changed or removed questions were kept as currently saved.');
    assert.equal(await page.getByLabel('Comment for question 1').inputValue(), 'Newer saved reflection');
    assert.equal(state.calls.filter(c => c.method === 'fixtureSaveQuestion').length, 0);
  });

  await test('Recovered stale template cannot overwrite a newer saved revision', async (page) => {
    await page.goto(`${origin}/admin/v2/templates`);
    await button(page, 'Synthetic Full Course · Full Course · revision 1').click();
    await page.locator('#template-title').fill('Old recovered edit');
    await dialog(page, () => page.reload(), true);
    state.templates[0].revision = 2; state.templates[0].document.title = 'Newer saved title';
    await button(page, 'Restore edits').click();
    await button(page, 'Save draft').click();
    await text(page, 'Synthetic stale template.');
    assert.equal(await page.locator('#template-title').inputValue(), 'Old recovered edit');
    assert.equal(state.templates[0].document.title, 'Newer saved title');
  });
  await test('Recovered private links stop when the batch schedule has changed', async (page) => {
    await page.goto(`${origin}/admin/v2/batches/${id(10)}/meeting`);
    await page.getByRole('textbox').fill('https://meet.google.com/abc-defg-hij');
    state.drafts[0].revision = 2;
    await dialog(page, () => page.reload(), true);
    await button(page, 'Restore edits').click();
    await text(page, 'The batch schedule changed.');
    assert.equal(await page.getByRole('textbox').inputValue(), '');
    assert.equal(state.calls.filter(c => c.method === 'saveV2MeetingDraft').length, 0);
    await button(page, 'Start fresh').click();
    await button(page, 'Discard edits').click();
  });
  await test('Student saving disables overlapping bulk actions and malformed receipts retain edits', async (page) => {
    await page.goto(`${origin}/practice/fixture/${id(70)}`);
    await page.getByLabel('Select all', { exact: true }).check();
    state.faults.fixtureSaveQuestion = { delay: 600, invalidReceipt: true };
    await page.getByLabel('Comment for question 1').fill('Keep this unsaved reflection');
    await page.getByRole('heading', { name: 'Synthetic worksheet' }).click();
    await text(page, 'Saving…');
    assert.equal(await button(page, 'Mark selected Done').isDisabled(), true);
    assert.equal(await page.getByLabel('Comment for question 1').isDisabled(), true);
    await text(page, 'Could not save. Retry this question.');
    assert.equal(await page.getByLabel('Comment for question 1').inputValue(), 'Keep this unsaved reflection');
    await page.reload();
    await button(page, 'Restore edits').click();
    assert.equal(await page.getByLabel('Comment for question 1').inputValue(), 'Keep this unsaved reflection');
    await button(page, 'Retry').click();
    await until(async () => assert.equal(await button(page, 'Retry').count(), 0));
  });
  await test('Pending recovery requires an explicit choice before replacing worksheet, meeting or publication work', async (page) => {
    await page.goto(`${origin}/practice/fixture/${id(70)}`);
    await page.getByLabel('Comment for question 1').fill('Choose before replacing this');
    await page.goto(`${origin}/admin`);
    await page.goto(`${origin}/practice/fixture/${id(70)}`);
    await visible(button(page, 'Restore edits'));
    assert.equal(await page.getByLabel('Comment for question 1').isDisabled(), true);
    await button(page, 'Start fresh').click();
    await button(page, 'Discard edits').click();
    assert.equal(await page.getByLabel('Comment for question 1').isDisabled(), false);
    await page.goto(`${origin}/admin/v2/batches/${id(10)}/meeting`);
    await page.getByRole('textbox').fill('https://meet.google.com/abc-defg-hij');
    await dialog(page, () => page.reload(), true);
    await visible(button(page, 'Restore edits'));
    assert.equal(await page.getByRole('textbox').isDisabled(), true);
    await button(page, 'Restore edits').click();
    assert.equal(await page.getByRole('textbox').isDisabled(), false);
    await dialog(page, () => page.getByRole('link', { name: '← Back to batch', exact: true }).click(), true);
    await button(page, 'Preview publication').click();
    await dialog(page, () => page.reload(), true);
    await visible(button(page, 'Restore edits'));
    assert.equal(await button(page, 'Preview publication').isDisabled(), true);
    await button(page, 'Start fresh').click();
    await button(page, 'Discard edits').click();
    assert.equal(await button(page, 'Preview publication').isDisabled(), false);
    assert.equal(state.publications.length, 0);
  });
  for (const width of [320, 390, 768]) {
    await test(`Responsive forms and long titles at ${width}px`, async (page) => {
      state.templates[0].document.title = 'W'.repeat(120);
      state.drafts[0].title = 'B'.repeat(120);
      await page.goto(`${origin}/admin/v2/templates`);
      await button(page, 'Full Course').click();
      await page.getByLabel('Title', { exact: true }).fill('Synthetic mobile template');
      await expand(page,'Optional live-class plan');await button(page, 'Add live class').click();
      await screenshot(page, `template-${width}`);
      await noOverflow(page);
      await dialog(page, () => page.getByRole('link', { name: 'Manage batch drafts' }).click(), true);
      await button(page, 'New batch draft').click();
      await screenshot(page, `batch-${width}`);
      await noOverflow(page);
      await button(page, `${'B'.repeat(120)} · Full Course · revision 1`).click();
      await button(page, 'Preview publication').click();
      await visible(button(page, 'Confirm publish'));
      await screenshot(page, `publication-${width}`);
      await noOverflow(page);
    }, { width, height: 844 });
  }
  await test('Mobile navigation has an accessible name and avoids hidden keyboard targets', async (page) => {
    await page.goto(`${origin}/admin/v2/templates`);
    const toggle = button(page, 'Open admin navigation');
    await visible(toggle);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.focus();
    await page.keyboard.press('Enter');
    const close = button(page, 'Close admin navigation');
    assert.equal(await close.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Escape');
    await visible(toggle);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await page.locator('body').click({ position: { x: 300, y: 200 } });
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.admin-sidebar')), false);
    }
    await screenshot(page, 'mobile-navigation');
  }, { width: 390, height: 844 });
}

try {
  console.info('Building disposable browser fixture from current sources.');
  const build = spawn(process.execPath, [next, 'build', '--webpack'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  build.stdout.pipe(log, { end: false }); build.stderr.pipe(log, { end: false });
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { build.kill('SIGTERM'); reject(new Error('Fixture build timed out')); }, 180000);
    build.on('error', reject);
    build.on('exit', (value) => { clearTimeout(timer); resolve(value); });
  });
  assert.equal(code, 0, `Fixture build failed; inspect ${path.join(output, 'fixture-server.log')}`);
  server = spawn(process.execPath, [next, 'start', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.pipe(log, { end: false }); server.stderr.pipe(log, { end: false });
  await until(async () => assert.equal((await fetch(`${origin}/admin`)).status, 200), 20000);
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}),
    headless: true,
  });
  console.info(`Fixture ready; Chromium ${browser.version()}.`);
  await runTests();
  assert.equal(blocked.length, 0, `Unexpected external browser requests: ${[...new Set(blocked)].join(', ')}`);
  assert.deepEqual(browserErrors, [], 'Unexpected browser runtime errors');
} catch (error) {
  results.push({ name: 'Harness', status: 'failed', error: error.message });
  console.error(error.message);
} finally {
  const hashes = {};
  for (const file of [...sources, 'src/app/globals.css']) {
    hashes[file] = createHash('sha256').update(await readFile(path.join(root, file))).digest('hex');
  }
  await writeFile(path.join(output, 'results.json'), JSON.stringify({
    baseCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
    mode: 'isolated UI fixture; synthetic auth and DAL; not staging or authorization evidence',
    stylesheetAdjustment: 'Remove external font imports from fixture globals.css; other copied screen files remain exact.',
    browser: browser?.version(), hashes, results, blockedOrigins: [...new Set(blocked)], browserErrors,
  }, null, 2) + '\n');
  await browser?.close();
  if (server) {
    const stopped = new Promise((resolve) => server.once('exit', resolve));
    server.kill('SIGTERM');
    await stopped;
  }
  backend.closeAllConnections();
  await new Promise((resolve) => backend.close(resolve));
  log.end();
  await rm(root, { recursive: true, force: true });
}
console.info(`${results.filter((r) => r.status === 'passed').length} passed; ${results.filter((r) => r.status === 'failed').length} failed. Evidence: ${output}`);
process.exitCode = results.some((r) => r.status === 'failed') ? 1 : 0;
