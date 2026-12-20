const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

// Exercise the actual popup, capture store, discovery and restore code on two
// synthetic pages. The toolbar tab grant and extension message transport are
// simulated here. extension.cjs covers Chromium's real worker and permissions.
const origin = 'http://localhost:9100';
const url = `${origin}/draft?thread=1#two`;
const fixture = `<!doctype html>
  <meta charset="utf-8">
  <textarea id="reply"></textarea>
  <div contenteditable="true" id="notes" style="white-space:pre-wrap">Here</div>`;
const root = path.resolve(__dirname, '..');

function installBrowserAdapter({ url }) {
  const listeners = [];
  const mem = {};
  window.chrome = {
    storage: {
      local: {
        async get(keys) {
          const ids = keys === null ? Object.keys(mem) : [keys].flat();
          return Object.fromEntries(ids.map(key => [key, structuredClone(mem[key])]));
        },
        async set(values) {
          Object.assign(mem, structuredClone(values));
          const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }]));
          for (const listener of listeners) listener(changes, 'local');
        },
      },
      onChanged: { addListener: listener => listeners.push(listener) },
    },
    runtime: { id: 'test', onMessage: { addListener: fn => { window.receive = fn; } } },
    tabs: {
      query: async () => [{ id: 1, url }],
      sendMessage: (id, msg, cb) => window.sendRequest(msg).then(cb),
    },
  };
  // Keep test copies out of the system clipboard.
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async text => { window.copied = text; } },
  });
}

test('find a saved passage, insert it and undo without losing newer edits', { timeout: 60000 }, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 720, height: 640 } });
  ctx.setDefaultTimeout(6000);
  const errors = [];
  const messages = [];
  ctx.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await ctx.route('**/*', route => {
    const request = new URL(route.request().url());
    if (request.origin !== origin) return route.abort();
    if (request.pathname === '/draft') return route.fulfill({ contentType: 'text/html', body: fixture });
    const file = path.resolve(root, '.' + request.pathname);
    if (!file.startsWith(root + path.sep)) return route.abort();
    return route.fulfill({ path: file });
  });
  await ctx.addInitScript(installBrowserAdapter, { url });
  const page = await ctx.newPage();
  await page.goto(url);
  for (const file of ['settings', 'safety', 'discovery', 'capture', 'storage', 'inject-restore']) {
    await page.addScriptTag({ path: path.join(root, file + '.js') });
  }
  const [id, noteId] = await page.evaluate(async () => {
    await typoGuardSettings.ready();
    typoGuardDiscovery.refreshEditors();
    return [...document.querySelectorAll('[data-tg-id]')].map(el => el.dataset.tgId);
  });
  assert.ok(id && noteId && id !== noteId);

  const popup = await ctx.newPage();
  const display = await ctx.newCDPSession(popup);
  await display.send('Emulation.setEmulatedMedia',{features:[
    {name:'prefers-reduced-transparency',value:'no-preference'},
    {name:'prefers-reduced-motion',value:'reduce'},
  ]});
  await popup.exposeFunction('sendRequest', message => {
    messages.push(message);
    return page.evaluate(request => new Promise(resolve => {
      window.receive(request, { id: 'test' }, resolve);
    }), message);
  });
  await popup.goto(`${origin}/popup.html`);
  await popup.evaluate(async ({ id, noteId, url }) => {
    // Pick midday in the browser's local time so sessions never straddle midnight.
    const base = new Date(2025, 10, 16, 14, 0).getTime();
    function save(key, text, offset, editorType = 'textarea', pageUrl = url) {
      return typoGuardStorage.saveCapture(key, {
        text, timestamp: base + offset, pageUrl, editorType, sequence: base + offset,
      });
    }
    await save(id, 'Another session', -70 * 60 * 1000);
    await save(id, 'First edit in this session', -24000);
    await save(id, 'Alpha\n\nThis missing passage matters.\n\nFinal', -5000);
    await save(noteId, 'Last\n\nMissing text\n\nOther', -2000, 'contenteditable');
    await save('tg-perm-v2-other', 'Another website', -6000, 'textarea', 'http://example.org/draft');
  }, { id, noteId, url });

  await popup.locator('[data-tab="history"]').click();
  const results = popup.locator('.history-item');
  await results.nth(4).waitFor();
  assert.equal(await popup.locator('.session-title').count(), 4, 'two nearby edits should share a session');
  await popup.locator('#site-filter').selectOption('localhost:9100');
  assert.equal(await results.count(), 4);
  await popup.locator('#date-filter').fill('2000-01-01');
  assert.equal(await results.count(), 0);
  await popup.locator('#date-filter').fill('2025-11-16');
  const search = popup.locator('#draft-search');
  await search.fill('MISSING passage');
  assert.equal(await results.count(), 1);
  assert.equal(await results.locator('mark').textContent(), 'missing passage');
  await popup.locator('.btn-pin').click();
  await popup.locator('.btn-pin[aria-pressed=true]').waitFor();
  await search.fill('');
  await popup.locator('#pinned-only').check();
  assert.equal(await results.count(), 1);

  const before = 'Alpha\n\nFinal\n\nKeep my edits';
  const reply = page.locator('#reply');
  await reply.fill(before);
  await reply.evaluate(el => el.setSelectionRange(7, 7));
  const compare = popup.locator('.btn-compare');
  const insert = popup.locator('#insert-selected');
  const undo = popup.locator('#btn-undo');
  await compare.click();
  await popup.locator('#comparison').waitFor();
  assert.equal(messages[0].pageUrl, url, 'the request must carry the actual page URL, including its hash');
  assert.equal(await popup.locator('.missing').count(), 1);
  assert.equal(await popup.locator('.new').count(), 1);
  await popup.locator('body').screenshot({path:'dist/compare.png'});
  await popup.locator('#copy-selected').click();
  assert.equal(await popup.evaluate(() => window.copied), 'This missing passage matters.');
  await insert.click();
  await undo.waitFor();
  assert.equal(await reply.inputValue(), 'Alpha\n\nThis missing passage matters.\n\nFinal\n\nKeep my edits');
  await undo.click();
  await undo.waitFor({ state: 'hidden' });
  assert.equal(await reply.inputValue(), before);

  // Changing the field after comparison invalidates insertion. Changing
  // it after an insertion must invalidate Undo too.
  await compare.click();
  await insert.waitFor();
  await reply.fill('Edited during comparison');
  await insert.click();
  await popup.locator('#popup-status.error').waitFor();
  assert.equal(await reply.inputValue(), 'Edited during comparison');
  await popup.locator('#back-to-list').click();
  await compare.click();
  await insert.click();
  await undo.waitFor();
  await reply.fill('Later edit');
  await undo.click();
  await undo.waitFor({ state: 'hidden' });
  assert.equal(await reply.inputValue(), 'Later edit');

  await popup.locator('#clear-filters').click();
  await search.fill('Missing text');
  const notes = page.locator('#notes');
  await notes.evaluate(el => {
    el.textContent = 'Last\n\nOther';
    el.focus();
    const range = document.createRange();
    range.setStart(el.firstChild, 6);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await compare.click();
  await popup.locator('#comparison').waitFor();
  assert.equal(await popup.locator('.missing').count(), 1);
  await insert.click();
  await undo.waitFor();
  assert.equal(await notes.innerText(), 'Last\n\nMissing text\n\nOther');
  await undo.click();
  await undo.waitFor({ state: 'hidden' });
  assert.equal(await notes.innerText(), 'Last\n\nOther');

  await compare.click();
  await popup.locator('#comparison').waitFor();
  await popup.evaluate(() => chrome.storage.local.set({ tg_vault: { version: 1 }, tg_locked: true, tg_revision: 40 }));
  await popup.locator('#locked-state').waitFor();
  assert.equal(await results.count(), 0);
  assert.equal(await popup.locator('.passage').count(), 0);
  assert.equal(await search.inputValue(), '');
  assert.deepEqual(errors, []);
});
