// Optional interop check after generating the synthetic Android and Windows
// fixtures via their test scripts. Never use private exports with this test.
const assert = require('node:assert/strict');
const {chromium}=require('playwright');
const path=require('node:path');
(async()=>{
const dir=path.resolve('dist/desktop');
const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:['--disable-extensions-except='+dir,'--load-extension='+dir,'--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
try{
const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker');
for(const platform of ['windows','android']) {
  const page=await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(worker.url().replace('background.js','library.html#vault'));
  await page.click('#readBox summary');
  await page.setInputFiles('#readBackup [type=file]','dist/native/'+platform+'-test.koggguard');
  await page.fill('#readBackup input[type=password]','sample-interop-2026');
  await page.click('#readBackup button');
  await page.locator('#backupItems article').first().waitFor();
  assert.equal(await page.locator('#backupItems article').count(),2);
  console.log(platform,'read by extension UI, 2 items');
  await page.getByRole('button',{name:'Save to clipboard library'}).first().click();
  await page.getByText('Saved as a local clip.').waitFor();
  await page.close();
}
const data=await worker.evaluate(()=>chrome.storage.local.get(['tg_clips','tg_settings']));
assert.equal(data.tg_clips.length,2);
assert.equal(data.tg_settings.captureEnabled,false);
console.log('Both test clips persisted without enabling capture.');
}finally{await ctx.close()}
})();
