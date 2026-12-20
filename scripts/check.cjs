const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const read = path => fs.readFileSync(path, 'utf8');
const source = paths => paths.map(read).join('\n;\n');

for (const file of fs.readdirSync('.').filter(f => f.endsWith('.js'))) {
  new vm.Script(read(file), { filename: file });
}
for (const file of ['manifest.json', 'manifest.firefox.json', 'manifest.mobile.json']) {
  const manifest = JSON.parse(read(file));
  assert.equal(manifest.name, 'koggguard');
  assert.equal(manifest.action.default_title, 'koggguard Recovery');
  assert.equal(manifest.version, require('../package.json').version);
  assert.deepEqual(manifest.permissions, ['storage', 'activeTab', 'alarms']);
  const content = manifest.content_scripts.flatMap(entry => entry.js);
  assert.deepEqual(content, require('../manifest.json').content_scripts[0].js);
  assert.equal(content[0], 'settings.js');
  assert.equal(content.at(-1), 'content.js');
  const background = manifest.background.scripts || [manifest.background.service_worker];
  const popup = read(manifest.action.default_popup);
  const scripts = [...popup.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);
  assert.ok(scripts.includes('popup.js') && scripts.includes('storage.js'));
  for (const files of [content, background, scripts, ['settings.js','storage.js','vault.js','library.js']]) {
    const js = source(files);
    new vm.Script(js); // Duplicate globals in the same isolated world fail here.
    assert.doesNotMatch(js, /\b(fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon\s*\()/);
  }
  for (const icon of Object.values(manifest.icons)) assert.ok(fs.statSync(icon).size);
  console.log(file + ': references, syntax, permissions, script order and static network scan OK');
}
