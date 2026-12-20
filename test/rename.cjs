// Manual release check: keep the original desktop archive in dist/, build the
// current package, then run node --test test/rename.cjs. No real profile is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { unzipSync } = require('fflate');
const { chromium } = require('playwright');

const dist = path.resolve(__dirname, '..', 'dist');
const desktop = path.join(dist, 'desktop');
const source = require('../manifest.json');
const pkg = require('../package.json');
const fixture = {
  draft: 'Synthetic migration draft with an accent, café, and an emoji 🌿.',
  clip: 'Pinned chapter outline for an imaginary book.',
  passphrase: 'a synthetic migration test phrase',
  settings: { showStatus: false, expiryDays: 30, excludedSites: ['ignored.test'] },
};

async function launch(profile, folder, verify, previousId) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, timeout: 30000,
    args: [
      '--disable-extensions-except=' + folder, '--load-extension=' + folder,
      '--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
  });
  try {
    context.setDefaultTimeout(10000);
    await context.route(/^https?:/, route => route.abort());
    // A persistent profile can briefly expose the old service worker while
    // Chromium installs the update. On restart open the old ID directly and
    // read the active manifest from the new extension page.
    const worker = previousId ? null : context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    const id = previousId || new URL(worker.url()).host;
    await page.goto('chrome-extension://' + id + '/' + source.options_ui.page);
    const identity = await page.evaluate(() => ({
      id: chrome.runtime.id, name: chrome.runtime.getManifest().name,
      version: chrome.runtime.getManifest().version,
    }));
    return await verify({ page, worker, identity });
  } finally {
    await context.close();
  }
}

const releases = [
  ['0.5.0',path.resolve(__dirname,'../landing/koggguard-0.5.0.zip')],
  ['0.4.0',path.join(dist,'typoguard-0.4.0.zip')],
];
for (const [version,artifact] of releases) test('upgrade from '+version+' preserves identity, encrypted drafts, pins, clips and settings',
  { timeout: 90000, skip: version === '0.4.0' && !fs.existsSync(artifact) }, async t => {
    const archive = unzipSync(fs.readFileSync(artifact));
    const original = JSON.parse(Buffer.from(archive['manifest.json']).toString('utf8'));
    const current = JSON.parse(fs.readFileSync(path.join(desktop, 'manifest.json'), 'utf8'));
    assert.equal(original.version, version);
    assert.ok(original.key, 'Use the original stable-ID desktop package');
    assert.equal(current.key, original.key, 'Changing this key orphans existing extension storage');
    assert.equal(current.name, source.name, 'Rebuild dist/desktop first');
    assert.equal(current.version, pkg.version, 'Rebuild dist/desktop first');

    const temp = fs.realpathSync(os.tmpdir());
    const root = fs.mkdtempSync(path.join(temp, 'extension-update-'));
    const profile = path.join(root, 'profile');
    const folder = path.join(root, 'unpacked');
    t.after(() => {
      // Only clean the unique, newly created test directory.
      assert.equal(fs.realpathSync(root), root);
      assert.equal(path.dirname(root), temp);
      assert.match(path.basename(root), /^extension-update-[a-zA-Z0-9]+$/);
      fs.rmSync(root, { recursive: true, maxRetries: 5, retryDelay: 250 });
    });
    for (const [name, bytes] of Object.entries(archive)) {
      const target = path.resolve(folder, name);
      assert.ok(target.startsWith(folder + path.sep), 'Invalid archive entry');
      if (name.endsWith('/')) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes, { flag: 'wx' });
    }

    const previous = await launch(profile, folder, async ({ worker, identity }) => {
      assert.equal(identity.name, original.name);
      assert.equal(identity.version, original.version);
      const raw = await worker.evaluate(async ({ draft, clip, passphrase, settings }) => {
        await chrome.storage.local.set({ tg_settings: settings });
        const editorId = 'tg-perm-v2-rename-test';
        const command = request => typoGuardStorage.enqueueWrite(request);
        const entry = { text: draft, pageUrl: 'https://example.test/story',
          timestamp: Date.now(), sequence: 1, editorType: 'textarea' };
        await command({ operation: 'save', editorId, entries: [entry] });
        await command({ operation: 'pin', editorId, version: entry });
        await command({ operation: 'clipAdd', kind: 'text', value: clip });
        await command({ operation: 'protect', passphrase });
        return chrome.storage.local.get(null);
      }, fixture);
      assert.ok(raw.tg_vault?.ciphertext);
      for (const secret of [fixture.passphrase, fixture.clip, fixture.draft]) {
        assert.equal(JSON.stringify(raw).includes(secret), false);
      }
      return { ...identity, vault: raw.tg_vault };
    });

    // Replace only files in our own unpacked copy. Restart the very same
    // persistent profile; neither browser storage nor session keys are seeded.
    fs.cpSync(desktop, folder, { recursive: true });
    await launch(profile, folder, async ({ page, identity }) => {
      assert.equal(identity.id, previous.id);
      assert.equal(identity.name, current.name);
      assert.equal(identity.version, current.version);
      const raw = await page.evaluate(() => chrome.storage.local.get(null));
      assert.deepEqual(raw.tg_vault, previous.vault);
      assert.deepEqual(raw.tg_settings, fixture.settings);
      const base = 'chrome-extension://' + identity.id + '/';
      await page.locator('#locked').waitFor();
      assert.equal((await page.locator('body').textContent()).includes(fixture.clip), false);
      await page.fill('#unlock [name="passphrase"]', fixture.passphrase);
      await page.click('#unlock button');
      await page.getByText(fixture.clip, { exact: true }).waitFor();
      await page.click('nav a[href="#privacy"]');
      assert.equal(await page.locator('#showStatus').isChecked(), false);
      assert.equal(await page.locator('#expiryDays').inputValue(), '30');
      await page.goto(base + current.action.default_popup);
      await page.locator('#editor-list .btn-pin[aria-pressed="true"]').waitFor();
      assert.ok((await page.locator('#editor-list').innerText()).includes(fixture.draft));
      t.diagnostic(previous.name + ' ' + previous.version + ' → ' + identity.name + ' ' +
        identity.version + ' · ' + identity.id);
    }, previous.id);
  });
