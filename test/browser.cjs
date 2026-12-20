const { chromium } = require('playwright');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = 'http://localhost:7397/';

async function checkFixture(browser, name) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve('.' + url.pathname);
    if (url.origin !== new URL(base).origin || !file.startsWith(process.cwd() + path.sep) ||
        !existsSync(file)) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.goto(base + 'test/' + name + '-tests.html');
  const panel = page.locator('#test-results');
  try {
    await panel.getByText(/assertions passed|^RESULT:/).waitFor({ timeout: 35000 });
    const text = await panel.innerText();
    console.log(name, text.split('\n').at(-1));
    assert.doesNotMatch(text, /FAIL/);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(name, errors, await panel.innerText());
    throw error;
  } finally {
    await page.close();
  }
}

async function checkSite(browser) {
  const url = require('node:url').pathToFileURL(path.resolve('landing/index.html')).href;
  for (const width of [320, 375, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 920 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('Remote resource: ' + r.url()); });
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.images].every(i => i.naturalWidth) &&
      [...document.querySelectorAll('a[href^="#"]')].every(a => document.getElementById(a.hash.slice(1)))));
    await page.fill('#draft', 'A lost reply\nwith a second line.');
    await page.click('#simulate');
    assert.equal(await page.inputValue('#draft'), '');
    await page.click('#recover');
    assert.equal(await page.inputValue('#draft'), 'A lost reply\nwith a second line.');
    await page.click('#reset');
    assert.notEqual(await page.inputValue('#draft'), 'A lost reply\nwith a second line.');
    const expected = ['koggguard-' + require('../manifest.json').version + '.zip',
      'koggguard-windows-0.2.0.zip','koggguard-android-0.2.0.apk'];
    const links = page.locator('.platform a[download]');
    assert.equal(await links.count(),3);
    for (const [i,name] of expected.entries()) {
      const download = page.waitForEvent('download');
      await links.nth(i).click();
      const saved = await download;
      assert.equal(saved.suggestedFilename(), name);
      assert.deepEqual(readFileSync(await saved.path()), readFileSync(path.join('landing',name)));
    }
    const toggle = page.locator('.material');
    if (await toggle.isVisible()) {
      const original = await toggle.getAttribute('aria-pressed');
      for (const pressed of [original === 'false',original === 'true']) {
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-pressed'),String(pressed));
        const blur = await page.locator('.topbar').evaluate(el=>getComputedStyle(el).backdropFilter);
        assert.equal(blur.includes('blur('),pressed);
      }
    }
    assert.equal(await page.locator('header .brand').innerText(), 'koggguard');
    assert.doesNotMatch(await page.locator('body').innerText(), /TypoGuard/i);
    for (const doc of ['support','privacy']) {
      await page.goto(new URL(doc+'.html',url).href);
      await page.evaluate(()=>document.fonts.ready);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
      const links = await page.locator('a').evaluateAll(anchors=>anchors.map(a=>a.href));
      for (const link of links.filter(link=>link.startsWith('file:'))) {
        assert.ok(existsSync(require('node:url').fileURLToPath(link)),link);
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Landing page', width + 'px', 'OK');
  }
}

(async () => {
  const browser = await chromium.launch();
  try {
    await Promise.all(['discovery', 'capture', 'e2e'].map(name => checkFixture(browser, name)));
    if (!process.argv.includes('--fixtures')) await checkSite(browser);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
