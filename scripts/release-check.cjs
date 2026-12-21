// Local release check. Run after npm test and node scripts/brand.cjs --screens.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {zipSync,unzipSync} = require('fflate');
const manifest = require('../manifest.json');
const {name,version} = manifest;
const prefix = name+'-'+version;
const read = file => fs.readFileSync(file);
const hash = data => createHash('sha256').update(data).digest('hex');
const file = suffix => 'dist/'+prefix+suffix+'.zip';
const store = unzipSync(read(file('-store')));
const desktop = unzipSync(read(file('')));
const site = unzipSync(read('dist/koggguard-site.zip'));
assert.equal(hash(read(file('-store'))),hash(read(file('-upgrade'))));
assert.equal(hash(read(file(''))),hash(site[prefix+'.zip']));
assert.equal(hash(read(file('-upgrade'))),hash(site[prefix+'-upgrade.zip']));
assert.deepEqual(Object.keys(site).sort(),fs.readdirSync('landing').sort());
for(const [entry,bytes] of Object.entries(site)) assert.equal(hash(bytes),hash(read('landing/'+entry)),entry);
const allow = new Set(['manifest.json',manifest.background.service_worker, ...manifest.content_scripts[0].js,
  ...Object.values(manifest.icons),'vault.js','sync.js','library.html','library.js','library.css','popup.js','popup.css','popup.html']);
assert.deepEqual(new Set(Object.keys(store)),allow);
assert.deepEqual(new Set(Object.keys(desktop)),allow);
for (const entry of allow) {
  assert.equal(hash(store[entry]),hash(read(entry)),entry);
  if (entry !== 'manifest.json') assert.equal(hash(store[entry]),hash(desktop[entry]),entry);
}
assert.ok(!manifest.key);
assert.equal(JSON.parse(Buffer.from(desktop['manifest.json'])).key,read('scripts/desktop-public-key.txt').toString().trim());
const checksums = Buffer.from(site['SHA256SUMS.txt']).toString().trim().split(/\r?\n/);
assert.equal(checksums.length,4);
for(const row of checksums) {
  const [checksum, filename] = row.split('  ');
  assert.equal(checksum,hash(site[filename]),filename);
}
const kit = { [path.basename(file('-store'))]:read(file('-store')), 'LISTING.md':read('docs/STORE-LISTING.md') };
for (const [asset,w,h] of [
  ['icon',128,128],['small-tile',440,280],['marquee',1400,560],
  ['compare',1280,800],['popup-history',1280,800],['clips',1280,800],['privacy',1280,800],['vault',1280,800]
]) {
  const data=read('dist/store/'+asset+'.png');
  assert.equal(data.readUInt32BE(16),w,asset);
  assert.equal(data.readUInt32BE(20),h,asset);
  kit['images/'+asset+'.png']=data;
}
assert.equal(hash(kit['images/icon.png']),hash(store['icons/128.png']));
fs.writeFileSync(file('-submission-kit'),zipSync(kit,{level:9}));
console.log('Verified store, desktop and upgrade archives, submission kit, site and branding for', prefix);
const files = [file(''),file('-upgrade'),file('-store'),file('-submission-kit'),'dist/koggguard-site.zip'];
if(process.argv.includes('--native')) {
  for(const f of ['koggguard-android-0.2.1.apk','koggguard-windows-0.2.1.zip']) {
    const target='dist/native/'+f;
    assert.equal(hash(read(target)),hash(site[f]),'Different public artifact for '+f);
    const entries=Object.keys(unzipSync(read(target)));
    assert.ok(!entries.some(x=>/\.jks$|\.p12$|\.keystore$|\.koggguard$|\.pfx$|\.dat$|\.key$|\.pem$/i.test(x)));
    assert.ok(entries.some(x=>/\.exe$|^classes\.dex$/.test(x)));
    files.push(target);
  }
}
fs.writeFileSync('dist/SHA256SUMS.txt',files.map(x=>hash(read(x))+'  '+x.slice(5)).join('\n')+'\n');
