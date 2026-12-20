const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

const dir = path.resolve(__dirname, '../dist/extension');
const fixture = `<!doctype html>
  <meta charset="utf-8">
  <style>body { margin-top: 160px } [contenteditable] { min-height: 40px }</style>
  <textarea id="reply" autocomplete="off"></textarea>
  <textarea id="existing">Untouched prefilled text</textarea>
  <textarea id="blocked" aria-label="Password"></textarea>
  <div id="notes" contenteditable="true"></div>`;

async function until(check, description) {
  const end = Date.now() + 8000;
  do {
    if (await check()) return;
    await delay(50);
  } while (Date.now() < end);
  assert.fail(`Timed out waiting for ${description}`);
}

test('packaged extension saves, restores and clears drafts across Chromium tabs', { timeout: 90000 }, async (t) => {
  assert.ok(existsSync(path.join(dir, 'manifest.json')), 'Run npm run build before testing');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(fixture);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  let context;
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await context?.close();
  });

  // Playwright manages a fresh temporary profile. Only this unpacked extension
  // and the loopback fixture are needed, with no user account or remote site.
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    timeout: 30000,
    args: [
      '--disable-extensions-except=' + dir, '--load-extension=' + dir,
      '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  context.setDefaultTimeout(8000);
  const pageErrors = [];
  context.on('page', (page) => page.on('pageerror', (error) => pageErrors.push(error.message)));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await require('./consent.cjs')(context, worker);
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().name), 'koggguard');
  const extension = new URL(worker.url());
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === origin || (url.protocol === extension.protocol && url.host === extension.host)
      ? route.continue() : route.abort();
  });

  const read = () => worker.evaluate(() => chrome.storage.local.get(null));
  const captured = async () => (await read()).tg_captures || {};
  const tabId = async (page) => {
    await page.bringToFront();
    return worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
  };
  const send = (id, message) => worker.evaluate(
    ([target, request]) => chrome.tabs.sendMessage(target, request), [id, message]
  );
  const open = async (fragment) => {
    const page = await context.newPage();
    await page.goto(`${origin}/draft?thread=1#${fragment}`);
    await page.locator('#reply[data-tg-id]').waitFor();
    assert.equal(await page.locator('#blocked').getAttribute('data-tg-id'), null);
    return { page, id: await tabId(page), reply: page.locator('#reply') };
  };

  const one = await open('one');
  const field = await one.reply.getAttribute('data-tg-id');
  const earlier = 'First version\nDraft on the first page.';
  const latest = 'Second version\nA longer local draft for the reload test.';
  await one.reply.fill(earlier);
  await one.reply.blur();
  await until(async () => (await captured())[field]?.at(-1)?.text === earlier, 'first save');
  await one.reply.fill(latest);
  await until(async () => (await captured())[field]?.at(-1)?.text === latest, 'debounced save');
  await one.page.locator('#blocked').fill('Synthetic fixture data');
  await one.page.locator('#blocked').blur();
  const two = await open('two');
  const secondField = await two.reply.getAttribute('data-tg-id');
  assert.notEqual(two.id, one.id);
  assert.notEqual(secondField, field);
  const history = await captured();
  assert.deepEqual(Object.keys(history), [field], 'untouched and sensitive fields must stay out of storage');
  assert.deepEqual(history[field].map(v => v.text), [earlier, latest]);
  const version = history[field][0];
  assert.equal(version.pageUrl, origin + '/draft');
  assert.equal(version.pageKey.length, 64);

  // Use the real popup message protocol. The worker can address each tab by
  // ID without needing an activeTab grant from a physical toolbar click.
  const request = {
    action: 'typoguard-restore', editorId: field, pageUrl: one.page.url(),
    editorType: version.editorType, text: version.text, allowOverwrite: false,
  };
  const wrongPage = await send(two.id, { ...request, editorId: secondField });
  assert.equal(wrongPage.success, false);
  assert.equal(await two.reply.inputValue(), '');
  assert.equal(await two.page.locator('.tg-recovery-banner').count(), 0);
  const mismatch = await send(one.id, { ...request, editorId: 'missing-editor' });
  assert.equal(mismatch.success, false);
  assert.equal(await one.reply.inputValue(), latest);
  assert.equal(await one.page.locator('#existing').inputValue(), 'Untouched prefilled text');

  await one.page.bringToFront();
  await one.reply.fill('');
  await one.page.reload();
  const banner = one.page.locator('.tg-recovery-banner');
  await banner.waitFor({ state: 'attached' });
  assert.equal(await one.reply.inputValue(), '');
  await one.page.keyboard.press('Alt+Shift+KeyR');
  await banner.waitFor({ state: 'detached' });
  assert.equal(await one.reply.inputValue(), latest);
  const blocked = await send(one.id, request);
  assert.equal(blocked.success, false);
  assert.equal(blocked.needsConfirmation, true);
  assert.equal(await one.reply.inputValue(), latest);
  const restored = await send(one.id, { ...request, allowOverwrite: true });
  assert.equal(restored.success, true);
  assert.equal(await one.reply.inputValue(), earlier);
  await one.reply.blur();

  const notes = two.page.locator('#notes');
  const noteId = await notes.getAttribute('data-tg-id');
  await notes.fill('Second tab editing host');
  await notes.blur();
  await until(async () => (await captured())[noteId]?.at(-1)?.text === 'Second tab editing host', 'editable save');

  // Exercise the packaged popup controls and the service worker, not mocks.
  const popup = await context.newPage();
  await popup.goto(new URL('popup.html', extension).href);
  await popup.locator('[data-tab="settings"]').click();
  const enabled = popup.locator('#setting-capture-enabled');
  const registered = async (expected) => Promise.all([one, two].map(({ page }) =>
    page.locator('#reply[data-tg-id]').waitFor({ state: expected ? 'attached' : 'detached' })
  ));
  await enabled.uncheck();
  await registered(false);
  await two.reply.fill('Skipped while paused');
  await two.reply.blur();
  await enabled.check();
  await registered(true);
  await popup.locator('#exclusion-input').fill(`${origin}/draft`);
  await popup.locator('#btn-add-exclusion').click();
  await registered(false);
  await two.reply.fill('Skipped while excluded');
  await two.reply.blur();
  await popup.locator('[data-remove-site="127.0.0.1"]').click();
  await registered(true);
  assert.equal((await captured())[secondField], undefined);
  await popup.locator('#exclusion-input').fill('unused.test');
  await popup.locator('#btn-add-exclusion').click();
  await popup.locator('[data-remove-site="unused.test"]').waitFor();

  // Removal must also invalidate recovery offers already visible in other
  // tabs, including the one offered for a contenteditable instead of a textarea.
  const offers = [one.page, two.page].map(page => page.locator('.tg-recovery-banner'));
  await Promise.all([one.page.reload(), two.page.reload()]);
  await Promise.all(offers.map(offer => offer.waitFor({ state: 'attached' })));
  await popup.locator('[data-tab="history"]').click();
  await popup.locator('[data-restore-id][data-capture-index="0"]').first().waitFor();
  popup.once('dialog', (dialog) => dialog.accept());
  await popup.locator('#btn-clear-all').click();
  await until(async () => (await read()).tg_cleared?.editorId === null, 'clear through the popup');
  await Promise.all(offers.map(offer => offer.waitFor({ state: 'detached' })));
  const cleared = await read();
  assert.deepEqual(cleared.tg_captures, {});
  assert.deepEqual(cleared.tg_metadata, {});
  assert.deepEqual(cleared.tg_settings.excludedSites, ['unused.test']);
  await registered(true);
  await two.reply.fill('New edit after clearing');
  await until(async () => (await captured())[secondField]?.at(-1)?.text === 'New edit after clearing', 'post-clear save');
  assert.deepEqual(Object.keys(await captured()), [secondField]);

  // A framework may unmount and replace a field in the middle of a
  // keystroke burst. Recover the last edit, including the end of long text.
  const dynamic = await open('dynamic');
  const long = 'A'.repeat(15000) + ' — last line';
  await dynamic.page.evaluate(value => {
    const editor = document.querySelector('#reply');
    editor.value = value;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    const replacement = document.createElement('textarea');
    replacement.id = editor.id;
    editor.replaceWith(replacement);
  }, long);
  await dynamic.page.locator('.tg-recovery-banner').waitFor({ state: 'attached' });
  await dynamic.page.keyboard.press('Alt+Shift+KeyR');
  // The shortcut now rechecks the version in the worker before insertion.
  await until(async () => (await dynamic.reply.inputValue()) === long, 'complete 15,000-character recovery');
  assert.equal(await dynamic.reply.inputValue(), long);

  // Do not save a field reclassified as sensitive before the timer fires.
  await dynamic.page.evaluate(() => {
    const field = document.querySelector('#existing');
    field.value = 'discard on reclassification';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.setAttribute('aria-label', 'One-time code');
    document.body.insertAdjacentHTML('beforeend', '<textarea></textarea><textarea></textarea><textarea id="optout" data-typoguard-ignore></textarea>');
  });
  await dynamic.page.locator('#existing[data-tg-id]').waitFor({ state: 'detached' });
  assert.equal(await dynamic.page.locator('#optout').getAttribute('data-tg-id'), null);
  const anonymous = dynamic.page.locator('textarea:not([id])').first();
  const anonId = await anonymous.getAttribute('data-tg-id');
  await anonymous.fill('copy this manually');
  await anonymous.blur();
  await until(async () => (await captured())[anonId]?.at(-1)?.copyOnly, 'copy-only ambiguous editor');
  const ambiguous = await send(dynamic.id, { ...request, editorId: anonId, pageUrl: dynamic.page.url(), allowOverwrite: true });
  assert.equal(ambiguous.success, false);
  assert.equal(await anonymous.inputValue(), 'copy this manually');
  assert.equal(Object.values(await captured()).flat().some(v => v.text === 'discard on reclassification'), false);
  assert.deepEqual(pageErrors, []);
});
