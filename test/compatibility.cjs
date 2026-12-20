// Run after npm run build. Only the packaged extension, a loopback web server
// and an empty Chromium profile are used. All sample writing is synthetic.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

const dir = path.resolve(__dirname, '..', process.env.KG_TEST_DIR || 'dist/extension');
const templates = {
  mail: '<div role="dialog"><div id="draft" aria-label="Message Body" role="textbox" contenteditable="true" aria-multiline="true"><div><br></div></div></div>',
  post: '<div id="composer"></div><script>setTimeout(() => {const field = document.createElement("div"); field.id = "draft"; field.contentEditable = "true"; field.setAttribute("role", "textbox"); field.setAttribute("aria-label", "Post text"); document.getElementById("composer").append(field);}, 60)</script>',
  chat: '<footer><div role="textbox" contenteditable="true" data-lexical-editor="true" aria-label="Type a message" id="draft"><p><br></p></div></footer>',
  prompt: '<form><textarea hidden></textarea><div class="ProseMirror" contenteditable="true" aria-label="Prompt" id="draft"><p><br></p></div></form>',
  application: '<form><label for="draft">Cover letter</label><textarea name="answer" id="draft"></textarea></form>',
  sensitive: [
    '<div contenteditable="true" id="parent"><span data-typoguard-ignore>Hidden from capture</span></div>',
    '<div data-koggguard-ignore><textarea id="optout"></textarea></div>',
    '<div contenteditable="true" id="child"><span autocomplete="one-time-code"></span></div>',
    '<textarea autocomplete="section-red billing cc-number" id="billing"></textarea>',
    '<textarea id="camel" aria-label="PassWord"></textarea>',
    '<form id="check"><textarea id="nearby"></textarea></form><input type="password" form="check">',
    '<textarea id="masked" style="-webkit-text-security:disc"></textarea>',
    '<label for="nested"><b>Recovery code</b></label><textarea id="nested"></textarea>',
    '<span id="description"><b>Message</b></span><textarea aria-labelledby="description" id="draft"></textarea>',
  ].join(''),
};

async function until(check, description, timeout = 5500) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(50);
  }
  assert.fail('Timed out waiting for ' + description);
}

test('packaged extension compatibility in isolated Chromium', { timeout: 125000 }, async t => {
  const server = http.createServer((req, res) => {
    const key = new URL(req.url, 'http://127.0.0.1').pathname.split('/')[1];
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store'});
    res.end('<!doctype html><meta charset="utf-8"><style>body{margin:180px 16px} [contenteditable]{min-height:50px;white-space:pre-wrap}</style>' +
      (templates[key] || templates.application));
  });
  server.listen(0,'127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let context;
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await context?.close();
  });
  context = await chromium.launchPersistentContext('', {
    channel:'chromium', headless:true, timeout:30000,
    args:[
      '--disable-extensions-except=' + dir, '--load-extension=' + dir,
      '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  context.setDefaultTimeout(5500);
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await require('./consent.cjs')(context, worker);
  const read = async () => worker.evaluate(async () => (await chrome.storage.local.get('tg_captures')).tg_captures || {});
  const latest = async id => (await read())[id]?.at(-1)?.text;
  const stored = (id, text) => until(async () => await latest(id) === text, 'the exact saved version');
  const current = field => field.evaluate(el => el instanceof HTMLTextAreaElement ? el.value : el.innerText);
  const open = async (scope, route) => {
    const page = await context.newPage();
    scope.after(() => page.close());
    await page.goto(origin + '/' + route);
    const field = page.locator('#draft');
    await page.locator('#draft[data-tg-id]').waitFor();
    const id = await field.getAttribute('data-tg-id');
    const banner = page.locator('.tg-recovery-banner');
    const restore = async () => {
      await banner.waitFor({state:'attached'});
      await page.keyboard.press('Alt+Shift+KeyR');
      await banner.waitFor({state:'detached'});
    };
    return { page, field, id, banner, restore };
  };
  const send = async (page, request) => {
    await page.bringToFront();
    return worker.evaluate(async msg => {
      const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
      return chrome.tabs.sendMessage(tab.id,msg);
    }, request);
  };
  const save = async ({field,id}, text) => {
    await field.fill(text);
    await field.blur();
    await stored(id,text);
  };

  t.diagnostic('Chromium ' + context.browser().version() + ' · ' + await worker.evaluate(() => chrome.runtime.getManifest().version));
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().name), 'koggguard');
  for (const name of ['mail','post','chat','prompt','application']) {
    await t.test(name + ' fixture retains multilingual text across refresh', async scope => {
      const {page, field, id, restore} = await open(scope, name + '?q=private#session');
      const text = 'Èdè Yorùbá • العربية • 日本語 • 👩🏿‍💻\nSecond line for ' + name;
      await field.fill(text);
      const rendered = await current(field);
      // Paragraph-based rich editors expose a blank line between blocks.
      // Compare the restored plain text to the browser's rendered text.
      assert.equal(rendered.replace(/\n\n/g,'\n'),text);
      await field.blur();
      await stored(id,rendered);
      assert.equal((await read())[id].at(-1).pageUrl, origin + '/' + name);
      await page.reload();
      await restore();
      assert.equal(await current(field),rendered);
    });
  }

  await t.test('offline edit, confirmed save, abrupt close and reopened draft', async scope => {
    const one = await open(scope, 'application/offline');
    const text = ('漢字 À — line '.repeat(80) + '\n').repeat(32) + 'full ending 👋';
    await context.setOffline(true);
    try { await save(one, text); }
    finally { await context.setOffline(false); }
    await one.page.close({runBeforeUnload:false});
    const two = await open(scope, 'application/offline');
    await two.restore();
    assert.equal(await current(two.field),text);
  });

  await t.test('a confirmed save survives a renderer crash', async scope => {
    const one = await open(scope, 'application/crash');
    const text = 'Confirmed before the renderer stopped';
    await save(one, text);
    const session = await context.newCDPSession(one.page);
    const crashed = one.page.waitForEvent('crash');
    session.send('Page.crash').catch(() => {});
    await crashed;
    await one.page.close();
    const two = await open(scope, 'application/crash');
    await two.restore();
    assert.equal(await current(two.field), text);
  });

  await t.test('same-page navigation separates identical editors and rejects wrong-page recovery', async scope => {
    const one = await open(scope,'application/steps?step=1');
    const oldUrl = one.page.url();
    await one.field.fill('Part one');
    await one.page.evaluate(() => {
      history.pushState({}, '', '?step=2');
      document.getElementById('draft').value = '';
    });
    await until(async () => {
      const id = await one.field.getAttribute('data-tg-id');
      return id && id !== one.id;
    },'new field scope');
    await stored(one.id,'Part one');
    const second = await one.field.getAttribute('data-tg-id');
    const result = await send(one.page, {
      action:'typoguard-restore', editorId:one.id, editorType:'textarea', pageUrl:oldUrl, text:'Part one',
    });
    assert.equal(result.success,false);
    assert.equal(await current(one.field),'');
    await save({...one,id:second}, 'Part two');
    assert.equal(await latest(one.id),'Part one');
    assert.equal((await read())[one.id].at(-1).pageUrl,origin + '/application/steps');
  });

  await t.test('nested opt-outs, protected metadata and form-linked fields stay out of storage', async scope => {
    const {page} = await open(scope,'sensitive');
    const blocked = ['parent','optout','child','billing','camel','nearby','masked','nested'];
    const unexpected = [];
    for (const key of blocked) {
      const field = page.locator('#' + key);
      if (await field.getAttribute('data-tg-id')) unexpected.push(key);
      await field.focus();
      await page.keyboard.insertText('private fixture ' + key);
      await field.blur();
    }
    await page.locator('#draft').focus();
    assert.deepEqual(unexpected, []);
    assert.equal(Object.values(await read()).flat().some(v => v.text.includes('private fixture')), false);
  });

  await t.test('a late ARIA label change invalidates pending text and re-enables a safe editor', async scope => {
    const {page, field, id} = await open(scope,'sensitive/late');
    await field.fill('drop this pending value');
    const label = page.locator('#description b');
    await label.evaluate(el => { el.firstChild.data = 'One-time code'; });
    await page.locator('#draft[data-tg-id]').waitFor({state:'detached'});
    await field.blur();
    assert.equal(await latest(id),undefined);
    await field.fill('');
    await label.evaluate(el => {el.textContent='Message';});
    await page.locator('#draft[data-tg-id]').waitFor();
    await save({field,id},'ordinary text');
    assert.deepEqual((await read())[id].map(v => v.text), ['ordinary text']);
  });

  await t.test('the last save in another tab invalidates this tab’s duplicate cache', async scope => {
    const first = await open(scope,'application/shared');
    const second = await open(scope,'application/shared');
    await save(first,'Version A');
    await save(second,'Version B');
    await first.field.fill('Temporary');
    await save(first,'Version A');
    assert.deepEqual((await read())[first.id].map(v => v.text),['Version A','Version B','Version A']);
  });

  await t.test('a recovery offer cannot restore a version removed by expiry', async scope => {
    const one = await open(scope,'application/stale');
    await save(one,'Expired draft');
    await one.page.reload();
    await one.banner.waitFor({state:'attached'});
    await worker.evaluate(async id => {
      const {tg_captures} = await chrome.storage.local.get('tg_captures');
      tg_captures[id][0].timestamp -= 2 * 86400000;
      await chrome.storage.local.set({tg_captures, tg_settings:{expiryDays:1}});
      await typoGuardStorage.enqueueWrite({operation:'expire'});
    },one.id);
    assert.equal(await latest(one.id), undefined);
    await one.page.keyboard.press('Alt+Shift+KeyR');
    await one.banner.waitFor({state:'detached'});
    assert.equal(await current(one.field),'');
  });

  await t.test('failed storage leaves prior history intact and the same edit is retryable', async scope => {
    const one = await open(scope,'application/pressure');
    await save(one,'Kept version');
    const limit = await worker.evaluate(() => {
      const config = typoGuardStorage.STORAGE_CONFIG;
      const old = config.maxTotalSizeBytes;
      config.maxTotalSizeBytes = 100;
      return old;
    });
    try {
      await one.field.fill('retry this');
      await one.field.blur();
      // The worker serializes requests, so the status check drains the write.
      await worker.evaluate(() => typoGuardStorage.enqueueWrite({operation:'vaultStatus'}));
      assert.equal(await latest(one.id),'Kept version');
    } finally {
      await worker.evaluate(n => { typoGuardStorage.STORAGE_CONFIG.maxTotalSizeBytes = n; }, limit);
    }
    await one.field.fill('Temporary');
    await save(one,'retry this');
  });

  await t.test('a controlled editor rejecting restored text on a microtask cannot report success', async scope => {
    const {page, field, id} = await open(scope, 'application/controlled');
    await field.evaluate(el => el.addEventListener('input',() => queueMicrotask(() => { el.value = ''; })));
    const response = await send(page, {
      action:'typoguard-restore', editorId:id, editorType:'textarea', pageUrl:page.url(), text:'Ignored by page',
    });
    assert.equal(await current(field),'');
    assert.equal(response.success,false);
  });

  assert.deepEqual(errors,[]);
});
