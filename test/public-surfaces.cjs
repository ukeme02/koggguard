// Manual compatibility check. This script requests public websites and
// never signs in or submits a form. Only the two public testing forms
// receive synthetic input, after Chromium has been taken offline.
// Keep it separate from the offline npm test suite.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const dir = path.resolve(__dirname, '..', process.env.KG_TEST_DIR || 'dist/extension');
const sites = {
  gmail: 'https://mail.google.com/',
  linkedin: 'https://www.linkedin.com/',
  whatsapp: 'https://web.whatsapp.com/',
  chatgpt: 'https://chatgpt.com/',
  form: 'https://httpbin.org/forms/post',
  passwordForm: 'https://www.selenium.dev/selenium/web/web-form.html',
};

test('signed-out public surfaces and disconnected demo forms', {timeout:160000}, async t => {
  // An ephemeral, empty profile cannot inherit existing website sessions.
  const context = await chromium.launchPersistentContext('', {
    channel:'chromium', headless:true, timeout:30000,
    args:['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  t.after(() => context.close());
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().name), 'koggguard');
  const reader = await context.newPage();
  await reader.goto(worker.url().replace(/\/background\.js$/, '/library.html#privacy'));
  await reader.waitForFunction(async () => (await chrome.storage.local.get('tg_settings')).tg_settings?.captureEnabled === false);
  t.diagnostic('Chromium ' + context.browser().version() + ' · ' +
    await reader.evaluate(() => chrome.runtime.getManifest().version) + ' · capture left paused');
  const demos = {};
  for (const [site, url] of Object.entries(sites)) {
    const page = await context.newPage();
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      // Wait briefly for client-rendered composers or sign-in screens.
      await page.waitForTimeout(3500);
      const status = await page.evaluate(() => {
        const fields = [...document.querySelectorAll('textarea,[contenteditable]')]
          .filter(el => el.getClientRects().length && (el.matches('textarea') || el.isContentEditable));
        return {
          host: location.hostname,
          visibleEditors: fields.length, registered: fields.filter(el => el.hasAttribute('data-tg-id')).length,
          passwordFields: document.querySelectorAll('input[type=password]').length,
          passwordRegistered: !!document.querySelector('input[type=password][data-tg-id]'),
        };
      });
      t.diagnostic(JSON.stringify({site, code:response.status(), ...status}));
      assert.equal(status.passwordRegistered, false);
      assert.equal(status.registered, 0);
      if (['form','passwordForm'].includes(site) && response.ok() && page.url() === url &&
          await page.locator('textarea:visible').count() === 1) demos[site] = page;
    } catch (err) {
      if (err.code === 'ERR_ASSERTION') throw err;
      t.diagnostic(JSON.stringify({site, unavailable:err.message.split('\n')[0]}));
    } finally {
      if (!demos[site]) await page.close();
    }
  }
  const saves = await reader.evaluate(async () => Object.keys((await chrome.storage.local.get('tg_captures')).tg_captures || {}).length);
  t.diagnostic('Fields saved during untouched page views: ' + saves);
  assert.equal(saves, 0);

  if (!demos.form || !demos.passwordForm) {
    t.diagnostic('Offline demo check skipped because one of the public forms was unavailable.');
    return;
  }
  await context.setOffline(true);
  await context.route(/^https?:/, route => route.abort());
  for (const [name,page] of Object.entries(demos)) {
    assert.equal(page.url(), sites[name]);
    assert.equal(await page.evaluate(() => navigator.onLine), false);
  }
  await reader.locator('#enabled').check();
  await demos.form.locator('textarea[data-tg-id]').waitFor({timeout:5000});
  assert.equal(await demos.passwordForm.locator('textarea[data-tg-id]').count(), 0);
  for (const [name,page] of Object.entries(demos)) {
    const field = page.locator('textarea:visible');
    await field.fill('Synthetic offline demo ' + name);
    await field.blur();
  }
  await reader.waitForFunction(async () => (await chrome.storage.local.get('tg_captures')).tg_captures, null, {timeout:5000});
  const texts = await reader.evaluate(async () => Object.values((await chrome.storage.local.get('tg_captures')).tg_captures).flat().map(v => v.text));
  assert.deepEqual(texts,['Synthetic offline demo form']);
  t.diagnostic('Offline opt-in saved the HTTPBin textarea and excluded the password-bearing Selenium form.');
});
