// Render the project's own SVG, fonts and illustration in Chromium.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    fs.mkdirSync('dist/store',{recursive:true});
    await page.goto(pathToFileURL(path.resolve('landing/index.html')).href);
    async function render(width,height,output,html,transparent=false) {
      await page.setViewportSize({width,height});
      await page.evaluate(({html,transparent})=>{
        document.body.removeAttribute('id');
        document.body.style.cssText='overflow:hidden;background:'+(transparent?'transparent':'radial-gradient(ellipse at 82% 30%,#bfebea,transparent 60%),radial-gradient(ellipse at 10% 70%,#fff0d9,transparent 62%),#f7faf4');
        document.body.innerHTML=html;
        return Promise.all([document.fonts.ready,...[...document.images].map(img=>img.decode())]);
      },{html,transparent});
      await page.evaluate(()=>document.fonts.ready);
      const bytes = await page.screenshot({path:output,omitBackground:transparent});
      assert.equal(bytes.readUInt32BE(16),width);
      assert.equal(bytes.readUInt32BE(20),height);
    }
    const logo = '<div class="brand"><img width="35" src="mark.svg" alt="">koggguard</div>';
    for (const w of [16,32,48,128]) {
      const size = w===128 ? 108 : w;
      await render(w,w,'icons/'+w+'.png','<main style="display:grid;place-items:center;height:100vh"><img width="'+size+'" height="'+size+'" src="mark.svg"></main>',true);
    }
    fs.copyFileSync('icons/128.png','dist/store/icon.png');
    const art='<img style="width:56%;position:absolute;right:1%;top:50%;transform:translateY(-50%) rotate(-6deg)" src="swallow.png">';
    for(const [w,h,target] of [[1200,630,'landing/share.png'],[1400,560,'dist/store/marquee.png']]) {
      await render(w,h,target,(w===1400 ? art.replace('56%','47%').replace('right:1%','right:3%') : art)+'<main style="width:55%;height:100vh;padding-left:7%;display:flex;flex-direction:column;justify-content:center;gap:5vh">'+logo+
        '<h1 style="font-size:6.9vw;line-height:1.06">Lost your draft?<br><em>Get it back.</em></h1></main>');
    }
    await render(440,280,'dist/store/small-tile.png','<main style="height:100vh;display:grid;place-items:center;align-content:center"><img src="swallow.png" width="277">'+logo+'</main>');
    if (process.argv.includes('--screens')) {
      const shots = [
        ['compare','Recover just the<br><em>missing lines.</em>','Select the paragraph you lost and insert it without overwriting your latest edits.',730],
        ['popup-history','Find the words<br><em>you remember.</em>','Filter your history by phrase, site or date. Pin a version you want to keep.',450],
      ];
      for(const [name,headline,explanation,width] of shots) {
        const visual='<img style="max-height:700px;max-width:100%;border-radius:16px;box-shadow:0 22px 50px #0a392421;border:1px solid #d7dfd7" src="../dist/'+name+'.png" width="'+width+'">';
        await render(1280,800,'dist/store/'+name+'.png','<main style="padding:0 5%;display:grid;height:100vh;grid-template-columns:38% 59%;gap:3%;align-items:center"><div>'+logo+
          '<h1 style="font-size:61px;margin:65px 0 24px;line-height:1.06">'+headline+'</h1><p style="font-size:21px;max-width:375px">'+explanation+'</p></div><div style="display:grid;justify-items:center">'+visual+'</div></main>');
      }
      for (const name of ['privacy','clips','vault']) {
        await render(1280,800,'dist/store/'+name+'.png','<img src="../dist/library-'+name+'.png" width="1280">');
      }
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
