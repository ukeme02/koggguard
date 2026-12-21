const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium}=require('playwright');
const {createHash}=require('node:crypto');
const root='https://ukeme02.github.io/koggguard/';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
(async()=>{
 const manifest=fs.readFileSync('landing/SHA256SUMS.txt','utf8').replaceAll('\r','');
 const expected=new Map(manifest.trim().split('\n').map(line=>{
   const [sum,filename]=line.split('  ');
   return [filename,sum];
 }));
 assert.equal(expected.size,4);
 const browser=await chromium.launch();
 try {
 const ctx=await browser.newContext({viewport:{width:1366,height:850}});
 const page=await ctx.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.status()>=400)errors.push(r.url()+' '+r.status())});
 const result=await page.goto(root,{waitUntil:'networkidle',timeout:45000});
 console.log('Public home',result.status(), page.url());
 assert.equal(result.status(),200);
 assert.equal(await page.locator('.brand').first().innerText(),'koggguard');
 const demo='A sample for a public recovery demo.';
 await page.fill('#draft',demo);
 await page.click('#simulate');
 await page.click('#recover');
 assert.equal(await page.inputValue('#draft'),demo);
 console.log('Live restore demo OK');
 await page.screenshot({path:'dist/public-home.png'});
 for(const doc of ['index.html','support.html','privacy.html']){
   const url = doc==='index.html'?root:root+doc;
   if(page.url()!==url)assert.equal((await page.goto(url)).status(),200);
   await page.evaluate(()=>document.fonts.ready);
   console.log(doc,await page.title());
   if(doc==='index.html')assert.equal(await page.locator('a[download]').count(),3);
   for (const link of await page.locator('a[download]').all()) {
    const download=page.waitForEvent('download');
    await link.click();
    const item=await download;
    const sum=hash(fs.readFileSync(await item.path()));
    const name=item.suggestedFilename();
    assert.equal(sum,expected.get(name),'Unexpected or stale download '+name);
    assert.equal(sum,hash(fs.readFileSync('landing/'+name)));
    expected.delete(name);
    console.log('Published file matches verified package',item.suggestedFilename(),sum);
   }
 }
 assert.deepEqual([...expected.keys()],[],'Missing published downloads');
 const sums=await ctx.request.get(root+'SHA256SUMS.txt');
 assert.equal(sums.status(),200);
 assert.equal((await sums.text()).replaceAll('\r',''),manifest);
 await page.setViewportSize({width:375,height:810});
 for(const doc of ['index.html','support.html','privacy.html']){
   await page.goto(root+doc);
   await page.evaluate(()=>document.fonts.ready);
   assert.ok(await page.evaluate(()=>innerWidth>=document.documentElement.scrollWidth&&Array.from(document.images).every(i=>i.naturalWidth)));
 }
 assert.deepEqual(errors,[]);
 console.log('Three mobile pages, images and scripts OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
