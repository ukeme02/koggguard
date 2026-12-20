const assert = require('node:assert/strict');

// Exercise the real opt-in instead of seeding storage behind the UI.
module.exports = async function consent(context, worker) {
  if (await worker.evaluate(() => chrome.runtime.getManifest().version.startsWith('0.4.'))) return;
  const url = new URL(worker.url()).host;
  const target = worker.url().replace(/\/background\.js$/, '/library.html#privacy');
  const deadline = Date.now() + 10000;
  let page;
  while (!page && Date.now() < deadline) {
    page = context.pages().find(p => p.url() === target);
    if (!page) await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(page, 'Missing first-run privacy screen for ' + url);
  await page.locator('#privacy').waitFor();
  assert.equal(await page.locator('#enabled').isChecked(), false);
  assert.equal(await page.evaluate(async () => (await chrome.storage.local.get('tg_settings')).tg_settings.captureEnabled), false);
  await page.check('#enabled');
  await page.waitForFunction(async () => (await chrome.storage.local.get('tg_settings')).tg_settings.captureEnabled);
  await page.close();
};
