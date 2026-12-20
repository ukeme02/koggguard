const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require('playwright');

// Delay worker replies deliberately. A local copy in the capture buffer is
// not proof that a draft reached storage.
test('focused field status follows actual writes, policies and the vault', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 420 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html',
    body: '<textarea id="reply"></textarea><input id="single"><input id="pass" type="password">' +
      '<textarea id="blocked" aria-label="One-time code"></textarea>',
  }));
  await page.goto('https://write.example.test/edit');
  await page.evaluate(() => {
    // Access the closed-root text in this synthetic same-world fixture only.
    const attach = Element.prototype.attachShadow;
    let badge;
    Element.prototype.attachShadow = function (options) {
      const root = attach.call(this, options);
      if (this.className === 'tg-field-status') badge = root;
      return root;
    };
    window.badgeText = () => badge?.host.isConnected && badge.querySelector('[role=status]').textContent;
    const prefs = {};
    const listeners = [];
    window.finishWrites = [];
    window.requests = [];
    window.changeStorage = (changes) => {
      Object.assign(prefs, changes);
      for (const fn of listeners) fn(Object.fromEntries(
        Object.entries(changes).map(([k,v]) => [k, { newValue: v }])
      ), 'local');
    };
    window.chrome = {
      storage: {
        local: {
          get: async keys => Object.fromEntries([keys].flat().map(k => [k, prefs[k]])),
          set: async values => window.changeStorage(values),
        },
        onChanged: { addListener: fn => listeners.push(fn) },
      },
      runtime: {
        onMessage: { addListener() {} },
        async sendMessage(request) {
          window.requests.push(request.operation);
          if (request.operation === 'vaultStatus') return new Promise(resolve => {
            window.sessionReady = () => resolve({ ok: true, result: { encrypted: true, locked: true } });
          });
          if (request.operation === 'recover') return { ok: true, result: {} };
          if (request.operation === 'save') return new Promise(resolve => {
            window.finishWrites.push(ok => resolve({ ok, result: ok }));
          });
          throw Error('Unexpected operation ' + request.operation);
        },
      },
    };
  });
  for (const name of ['settings', 'safety', 'discovery', 'capture', 'storage', 'recovery-banner', 'status', 'content']) {
    await page.addScriptTag({ path: join(__dirname, '..', name + '.js') });
  }
  const reply = page.locator('#reply');
  const badge = page.locator('.tg-field-status');
  const shows = text => page.waitForFunction(s => window.badgeText()?.includes?.(s), text);
  const setting = patch => page.evaluate(p => window.typoGuardSettings.updateSettings(p), patch);
  const change = patch => page.evaluate(p => window.changeStorage(p), patch);
  const edit = async value => {
    await reply.fill(value);
    await reply.dispatchEvent('input');
    await reply.evaluate(field => window.typoGuardCaptureEngine.flush(
      window.typoGuardDiscovery.getEditorRegistry().get(field)
    ));
  };
  const finish = ok => page.evaluate(result => window.finishWrites.shift()(result), ok);

  await page.waitForFunction(() => !!window.sessionReady);
  await page.evaluate(() => window.typoGuardDiscovery.refreshEditors());
  assert.equal(await reply.getAttribute('data-tg-id'), null);
  await page.evaluate(() => window.sessionReady());
  await reply.focus();
  await shows('Vault locked');
  assert.equal(await reply.getAttribute('data-tg-id'), null);
  await change({ tg_locked: false });
  await shows('Ready');
  assert.ok(await reply.getAttribute('data-tg-id'));

  await edit('synthetic draft');
  await shows('Saving');
  assert.equal(await badge.evaluate(h => h.shadowRoot), null);
  assert.equal(await badge.textContent(), '');
  await finish(false);
  await shows('Save failed');
  await edit('synthetic draft');
  await edit('newer draft');
  await finish(true);
  await shows('Saving');
  await finish(true);
  await shows('Saved ');
  assert.match(await page.evaluate(() => window.badgeText()), /Saved \d+:\d+/);
  const box = await badge.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 360);

  await edit('discard on clear');
  await change({ tg_cleared: { editorId: null } });
  await finish(true);
  await shows('Ready');
  await edit('discard on lock');
  await change({ tg_locked: true });
  await finish(true);
  await shows('Vault locked');
  await change({ tg_locked: false });
  await shows('Ready');

  await setting({ allowedOnly: true });
  await shows('Excluded');
  assert.equal(await reply.getAttribute('data-tg-id'), null);
  await page.evaluate(() => window.typoGuardSettings.addAllowedSite('example.test'));
  await shows('Ready');
  await setting({ excludedSites: ['write.example.test'] });
  await shows('Excluded');
  await page.evaluate(() => window.typoGuardSettings.updateSettings({
    excludedSites: [], pauseUntil: Date.now() + 400,
  }));
  await shows('Paused');
  assert.equal(await reply.getAttribute('data-tg-id'), null);
  await shows('Ready');
  assert.ok(await reply.getAttribute('data-tg-id'));
  assert.deepEqual(await page.evaluate(() => {
    const prefs = { expiryDays: 14, siteExpiry: { 'example.test': 7, 'write.example.test': 0 } };
    return ['other.test', 'docs.example.test', 'sub.write.example.test'].map(host => tgExpiryDays(prefs, host));
  }), [14, 7, 0]);

  await page.locator('#single').focus();
  await shows('Unsupported');
  await page.locator('#blocked').focus();
  await shows('Excluded');
  await page.locator('#pass').focus();
  assert.equal(await badge.count(), 0);
  await reply.focus();
  await shows('Ready');
  await reply.evaluate(node => {
    const next = document.createElement('textarea');
    next.id = 'reply';
    node.replaceWith(next);
    next.focus();
  });
  await shows('Ready');
  await setting({ showStatus: false });
  assert.equal(await badge.count(), 0);
  await setting({ showStatus: true });
  await shows('Ready');
  await reply.blur();
  assert.equal(await badge.count(), 0);
  assert.equal(await page.evaluate(() => window.requests.includes('recover')), true);
  assert.deepEqual(errors, []);
});
