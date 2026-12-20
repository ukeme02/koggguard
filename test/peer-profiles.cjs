// Exercise both running extension packages with separate stores. The test relays
// only the browser sync area, without an external account or network connection.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const path = require('node:path');
const consent = require('./consent.cjs');
const passphrase = 'isolated sync test phrase';
const folder = path.resolve('dist/desktop');

async function desktop(t, text, site) {
  const context = await chromium.launchPersistentContext('', {
    channel:'chromium', headless:true, timeout:40000, args:[
      '--disable-extensions-except='+folder, '--load-extension='+folder,
      '--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND'
    ]
  });
  t.after(() => context.close());
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await consent(context,worker);
  await worker.evaluate(async ({text,site}) => {
    const editorId = 'tg-perm-v2-profile';
    const entry = {text,timestamp:Date.now(),sequence:1,pageUrl:'https://'+site+'/private?thread=123',editorType:'textarea'};
    const cmd = req => typoGuardStorage.enqueueWrite(req);
    await cmd({operation:'save',editorId,entries:[entry]});
    const version = (await cmd({operation:'history'})).captures[editorId][0];
    await cmd({operation:'pin',editorId,version});
    await cmd({operation:'clipAdd',kind:'text',value:'local clip only'});
  },{text,site});
  const page = await context.newPage();
  await page.goto(worker.url().replace('background.js','library.html#sync'));
  const read = () => worker.evaluate(() => chrome.storage.sync.get(null));
  async function connect(pass) {
    for (const name of ['passphrase','repeat']) await page.fill('#syncEnable [name='+name+']',pass);
    await page.click('#connect');
  }
  return {page,worker,read,connect};
}

test('two isolated Chromium profiles exchange encrypted pins through a simulated transport', {timeout:90000},async t=>{
  const a = await desktop(t,'Autumn in Lagos 🌿','first.test');
  const b = await desktop(t,'The next chapter','second.test');
  assert.equal(a.worker.url(),b.worker.url());
  async function deliver(source,target) {
    const snapshot = await source.read();
    assert.ok(Object.keys(snapshot).length);
    assert.doesNotMatch(JSON.stringify(snapshot), /Autumn|chapter|clip only|private|123\b.*thread|first\.test|second\.test|isolated sync/);
    await target.worker.evaluate(values => chrome.storage.sync.set(values),snapshot);
  }
  await a.connect(passphrase);
  await a.page.locator('#publish').waitFor();
  await deliver(a,b);
  const prior = await b.read();
  await b.connect('wrong phrase used in this test');
  await b.page.locator('#notice.error').waitFor();
  assert.deepEqual(await b.read(), prior);
  await b.connect(passphrase);
  await b.page.getByText('Autumn in Lagos 🌿',{exact:true}).waitFor();
  await deliver(b,a);
  await a.page.getByText('The next chapter',{exact:true}).waitFor();
  await a.page.getByRole('button',{name:'Save to clipboard library'}).click();
  await a.page.getByText('Saved as a local clip.').waitFor();
  const clips = await a.worker.evaluate(async () => (await chrome.storage.local.get('tg_clips')).tg_clips);
  assert.ok(clips.some(clip=>clip.value==='The next chapter'));
  b.page.once('dialog',d=>d.accept());
  await b.page.click('#disableSync');
  await b.page.locator('#syncEnable').waitFor();
  assert.deepEqual(await b.read(),prior);
});
