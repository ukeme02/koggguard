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
const site = {};
for (const name of ['index.html','privacy.html','support.html','share.png',path.basename(archiveBase) + '-upgrade.zip','site.css','site.js','swallow.png','mark.svg',filename,
  'dm-sans-LICENSE.txt','newsreader-LICENSE.txt','dm-sans-latin-wght-normal.woff2',
  'newsreader-latin-wght-normal.woff2','newsreader-latin-wght-italic.woff2']) {
  site[name] = fs.readFileSync('landing/' + name);
}
fs.writeFileSync('dist/koggguard-site.zip', zip(site));
