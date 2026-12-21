// Package exactly the runtime files. The stable development public key gives
// fresh unpacked installs the same ID on different machines. Never add a new
// ID to an existing v0.3 folder, which would orphan its local storage.
const fs = require('node:fs');
const path = require('node:path');
const { zipSync } = require('fflate');
const manifest = require('../manifest.json');
const files = [
  'manifest.json', manifest.background.service_worker, ...manifest.content_scripts[0].js,
  'vault.js', 'sync.js', 'library.html', 'library.css', 'library.js',
  manifest.action.default_popup, 'popup.js', 'popup.css', ...Object.values(manifest.icons),
];
const zip = bundle => zipSync(bundle, {level:9, mtime:new Date('2026-01-01T00:00:00Z')});
const filename = manifest.name + '-' + manifest.version + '.zip';
const archiveBase = 'dist/' + manifest.name + '-' + manifest.version;

function build(folder, stable) {
  const bundle = {};
  for (const name of files) {
    const target = path.join('dist', folder, name);
    fs.mkdirSync(path.dirname(target), {recursive:true});
    if (stable && name === 'manifest.json') {
      const key = fs.readFileSync('scripts/desktop-public-key.txt', 'utf8').trim();
      bundle[name] = Buffer.from(JSON.stringify({...manifest,key},null,2) + '\n');
    } else bundle[name] = fs.readFileSync(name);
    fs.writeFileSync(target, bundle[name]);
  }
  const archive = zip(bundle);
  fs.writeFileSync(archiveBase + (stable ? '' : '-upgrade') + '.zip',archive);
  if (stable) fs.writeFileSync(path.join('landing',filename), archive);
  else {
    fs.writeFileSync(archiveBase + '-store.zip', archive);
    fs.writeFileSync(path.join('landing',path.basename(archiveBase) + '-upgrade.zip'), archive);
  }
  console.log('koggguard ' + manifest.version + ' · ' + folder + ' · ' + files.length + ' files');
}
build('extension',false);
build('desktop',true);
// Preserve previously released URLs. A normal build uses the reviewed,
// versioned companions in the project. Refresh those only for a native release.
const companions = ['koggguard-windows-0.2.1.zip','koggguard-android-0.2.1.apk'];
if (process.argv.includes('--native')) {
  for (const file of companions) fs.copyFileSync('dist/native/'+file,'landing/'+file);
}
const upgrade = path.basename(archiveBase) + '-upgrade.zip';
const {createHash} = require('node:crypto');
const checks = [filename,upgrade,...companions].map(f =>
  createHash('sha256').update(fs.readFileSync('landing/'+f)).digest('hex')+'  '+f);
fs.writeFileSync('landing/SHA256SUMS.txt', checks.join('\n')+'\n');
const site = {};
for (const name of ['index.html','privacy.html','support.html','share.png',upgrade,...companions,'SHA256SUMS.txt',
  'koggguard-windows-0.2.0.zip','koggguard-android-0.2.0.apk',
  'koggguard-0.5.0.zip','koggguard-0.5.0-upgrade.zip','site.css','site.js','swallow.png','mark.svg',filename,
  'dm-sans-LICENSE.txt','newsreader-LICENSE.txt','dm-sans-latin-wght-normal.woff2',
  'newsreader-latin-wght-normal.woff2','newsreader-latin-wght-italic.woff2']) {
  site[name] = fs.readFileSync('landing/' + name);
}
fs.writeFileSync('dist/koggguard-site.zip', zip(site));
