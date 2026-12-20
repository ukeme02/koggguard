const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { setTimeout: delay } = require('node:timers/promises');

test('packaged Library protects drafts, clips, screenshots, backups and sync', {timeout:90000}, async t => {
  const dir = path.resolve('dist/desktop');
  const context = await chromium.launchPersistentContext('', {
    channel:'chromium', headless:true,
    args:['--disable-extensions-except='+dir, '--load-extension='+dir,
      '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(6500);
  const errors = [];
  context.on('page', p => p.on('pageerror', err => errors.push(err.message)));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await require('./consent.cjs')(context, worker);
  const base = 'chrome-extension://' + new URL(worker.url()).host;
  const page = await context.newPage();
  await page.setViewportSize({width:1280,height:950});
  const display = async target => {
    const client = await context.newCDPSession(target);
    await client.send('Emulation.setEmulatedMedia',{features:[
      {name:'prefers-reduced-transparency',value:'no-preference'},
      {name:'prefers-reduced-motion',value:'reduce'},
    ]});
  };
  await display(page);
  const local = () => worker.evaluate(() => chrome.storage.local.get(null));
  const until = async (fn,description) => {
    const deadline = Date.now()+7000;
    do {
      if (await fn()) return;
      await delay(50);
    } while(Date.now()<deadline);
    assert.fail(description + ' · ' + await page.locator('#notice').textContent());
  };
  const click = sel => page.locator(sel).first().click();
  const go = async hash => {
    await click('nav a[href="#'+hash+'"]');
    await page.locator('#'+hash).waitFor();
  };
  const pass = 'local test vault number one';
  const sync = 'temporary test sync phrase';
  const fillPass = async (id, phrase) => {
    await page.fill(id + ' [name="passphrase"]', phrase);
    if (await page.locator(id+' [name="repeat"]').count()) await page.fill(id+' [name="repeat"]', phrase);
    await click(id+' button');
  };
  const shot = async name => {
    await page.evaluate(() => window.scrollTo(0,0));
    await page.screenshot({path:'dist/library-'+name+'.png',fullPage:true});
  };
  try {
    await page.goto(base + '/library.html');
    await page.locator('#clips').waitFor();
    const clip = 'A fragment to finish the essay later.';
    await page.fill('#clipText',clip);
    await click('#saveClip');
    await page.getByText(clip,{exact:true}).waitFor();
    await page.setInputFiles('#imageFile','icons/128.png');
    await page.locator('#preview').waitFor();
    await click('#saveClip');
    await page.locator('#clipList img').waitFor();
    await until(async () => (await local()).tg_clips?.length === 2, 'Clips not stored');
    await shot('clips');
    await page.fill('#clipSearch','essay');
    assert.equal(await page.locator('#clipList article').count(),1);
    await go('privacy');
    for (const mode of ['solid','glass','system']) {
      await page.selectOption('#surface',mode);
      await until(async () => (await local()).tg_surface===mode,'Appearance did not persist');
      assert.equal(await page.locator('html').getAttribute('data-surface'), mode==='solid'?'solid':'glass');
    }
    await click('#allowedOnly');
    await page.fill('#siteForm input','https://www.example.org/blog');
    await click('#siteForm button');
    await page.getByText('example.org',{exact:true}).waitFor();
    await click('#pause');
    await page.getByRole('button',{name:'Resume now'}).waitFor();
    await click('#pause');
    await page.selectOption('#expiryDays','30');
    await click('#defaultExpiry button');
    await page.fill('#siteExpiry input','example.org');
    await page.selectOption('#siteExpiry select','7');
    await click('#siteExpiry button');
    await until(async () => (await local()).tg_settings?.siteExpiry?.['example.org']===7,'Expiry not stored');
    assert.equal((await local()).tg_settings.expiryDays,30);
    await shot('privacy');
    const draftText = 'These are my saved lines.\n\nBoth paragraphs belong here.';
    await worker.evaluate(async text => {
      await typoGuardStorage.enqueueWrite({operation:'save', editorId:'tg-perm-v2-demo', entries:[{
        text, timestamp:Date.now(), sequence:1, pageUrl:'https://example.org/story?x=42', editorType:'textarea'
      }]});
    }, draftText);
    await go('vault');
    await fillPass('#protect',pass);
    await page.locator('#lock').waitFor();
    const raw = await local();
    assert.ok(raw.tg_vault?.ciphertext);
    for (const secret of [pass,clip,'Both paragraphs','data:image/png']) {
      assert.equal(JSON.stringify(raw).includes(secret),false);
    }
    await shot('vault');
    const popup = await context.newPage();
    await display(popup);
    await popup.setViewportSize({width:450,height:650});
    await popup.goto(base+'/popup.html');
    await popup.locator('#editor-list .btn-pin').first().click();
    await popup.locator('#editor-list .btn-pin[aria-pressed="true"]').waitFor();
    await popup.click('[data-tab="history"]');
    await popup.fill('#draft-search','saved lines');
    await popup.check('#pinned-only');
    await popup.locator('#history-items .history-item').first().waitFor();
    await popup.screenshot({path:'dist/popup-history.png'});
    await page.bringToFront();
    await click('#lock');
    await page.locator('#locked').waitFor();
    await popup.locator('#locked-state').waitFor();
    assert.equal((await page.locator('body').textContent()).includes(clip),false);
    assert.equal((await popup.locator('body').textContent()).includes('Both paragraphs'),false);
    await fillPass('#unlock','incorrect phrase');
    await page.locator('#notice.error').waitFor();
    assert.equal((await local()).tg_locked,true);
    await fillPass('#unlock',pass);
    await page.locator('#vault').waitFor();
    const next = page.waitForEvent('download');
    await fillPass('#backup',pass);
    const download = await next;
    assert.match(download.suggestedFilename(), /^koggguard-\d+\.koggguard$/);
    const bytes = fs.readFileSync(await download.path());
    assert.ok(!bytes.toString().includes(clip));
    await click('#readBox summary');
    await page.setInputFiles('#readBackup [type="file"]',{name:'drafts.typoguard',mimeType:'application/json',buffer:bytes});
    await fillPass('#readBackup',pass);
    await page.locator('#backupItems img').waitFor();
    assert.equal(await page.locator('#backupItems article').count(),3);
    await page.check('#backup [name="pins"]');
    const transfer = page.waitForEvent('download');
    await fillPass('#backup',pass);
    const payload = JSON.parse(fs.readFileSync(await (await transfer).path(),'utf8'));
    const pinsOnly = await page.evaluate(async ({payload,pass}) =>
      tgVault.open(payload,await tgVault.derive(pass,payload.salt)),{payload,pass});
    assert.deepEqual(pinsOnly.captures,{});
    assert.deepEqual(pinsOnly.clips.map(c=>c.value),[draftText]);
    assert.doesNotMatch(JSON.stringify(pinsOnly), /example\.org|data:image|essay/);
    await go('sync');
    await fillPass('#syncEnable',sync);
    await page.locator('#publish').waitFor();
    let synced = await worker.evaluate(() => chrome.storage.sync.get(null));
    assert.ok(Object.keys(synced).length >= 2);
    assert.ok(!JSON.stringify(synced).includes('Both paragraphs'));
    assert.ok(!JSON.stringify(synced).includes(sync));
    await shot('sync');
    await click('#lock');
    await page.locator('#locked').waitFor();
    assert.deepEqual(await worker.evaluate(() => chrome.storage.session.get(null)),{});
    await fillPass('#unlock',pass);
    await page.locator('#syncEnable').waitFor();
    await fillPass('#syncEnable',sync);
    await page.locator('#publish').waitFor();
    page.once('dialog',d => d.accept());
    await click('#disableSync');
    await until(async () => !(await local()).tg_sync_options.enabled,'Disconnect');
    await until(async () => !Object.keys(await worker.evaluate(() => chrome.storage.sync.get(null))).length, 'Remove own sync copy');
    await go('clips');
    await page.locator('#clipList img').waitFor();
    page.once('dialog',d=>d.accept());
    await click('#clearClips');
    await page.locator('#clipList .empty').waitFor();
    assert.deepEqual(errors,[]);
  } catch (error) {
    console.error(errors,await page.locator('body').innerText());
    await shot('failure');
    throw error;
  }
});
