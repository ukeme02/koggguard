const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const passphrase = 'mountains meet the ocean';
const day = 86400000;
const pageUrl = 'https://letters.test/write';

function area() {
  const data = {};
  return {
    data,
    async get(keys) {
      const list = keys === null ? Object.keys(data) : [keys].flat();
      return structuredClone(Object.fromEntries(list.filter(k => k in data).map(k => [k, data[k]])));
    },
    async set(patch) { Object.assign(data, structuredClone(patch)); },
    async remove(keys) { for (const k of [keys].flat()) delete data[k]; },
  };
}

// New JS globals on every worker start. Only browser storage survives, with a
// fresh session area when simulating a browser restart. Use real Web Crypto.
function worker(local = area(), session = area()) {
  let now = Date.UTC(2026, 11, 1);
  const ctx = vm.createContext({
    chrome: { storage: { local, session } },
    crypto: webcrypto, TextEncoder, TextDecoder, URL, atob, btoa,
    Date: class extends Date { static now() { return now; } },
  });
  for (const filename of ['settings.js', 'vault.js', 'storage.js']) {
    vm.runInContext(readFileSync(join(__dirname, '..', filename), 'utf8'), ctx, { filename });
  }
  const api = ctx.typoGuardStorage;
  const cmd = async (name, args) => structuredClone(await api.command(name, args));
  const save = (id, text, url = pageUrl) => api.saveCapture(id, {
    text, timestamp: now, pageUrl: url, editorType: 'textarea',
  });
  return { local, session, api, cmd, save, advance(days) { now += days * day; } };
}

test('protect migrates history and clips, then keeps new edits and independent clears encrypted', async () => {
  const { local, session, cmd, save } = worker();
  await save('a', 'earlier draft');
  await cmd('clipAdd', { kind: 'text', value: 'earlier clipboard entry' });
  const original = structuredClone(local.data);
  await assert.rejects(cmd('protect', { passphrase: 'short' }), /12 characters/);
  assert.deepEqual(local.data, original);
  await cmd('protect', { passphrase });
  const initialIv = local.data.tg_vault.iv;
  assert.ok(initialIv && local.data.tg_vault.ciphertext);
  assert.equal(await save('b', 'new protected draft 🌿'), true);
  const image = 'data:image/png;base64,QUJD';
  await cmd('clipAdd', { kind: 'image', value: image });
  assert.notEqual(local.data.tg_vault.iv, initialIv);
  assert.deepEqual(local.data.tg_captures, {});
  assert.deepEqual(local.data.tg_metadata, {});
  assert.deepEqual(local.data.tg_clips, []);
  assert.deepEqual(Object.keys(session.data), ['tg_vault_key']);
  for (const secret of [passphrase, session.data.tg_vault_key, pageUrl, 'earlier draft', 'new protected draft',
    'earlier clipboard entry', image]) {
    assert.equal(JSON.stringify(local.data).includes(secret), false);
  }
  const history = await cmd('history');
  assert.equal(history.captures.a[0].text, 'earlier draft');
  assert.equal(history.captures.b[0].text, 'new protected draft 🌿');
  assert.deepEqual(history.metadata.a, original.tg_metadata.a);
  await cmd('clear', { editorId: 'a' });
  assert.deepEqual(Object.keys((await cmd('history')).captures), ['b']);
  await cmd('clearAll');
  assert.deepEqual((await cmd('history')).captures, {});
  assert.deepEqual((await cmd('clips')).map(c => c.value), [image, 'earlier clipboard entry']);
  await cmd('clipsClear');
  assert.deepEqual(await cmd('clips'), []);
  assert.deepEqual(await cmd('vaultStatus'), { encrypted: true, locked: false });
});

test('locking removes session keys and prevents reading, overwriting or clearing drafts', async () => {
  const { local, session, cmd, save } = worker();
  await save('a', 'saved before lock');
  await cmd('protect', { passphrase });
  await session.set({ tg_sync_key: 'mock sync key' });
  await cmd('lock');
  assert.deepEqual(session.data, {});
  const before = structuredClone(local.data);
  assert.deepEqual(await cmd('history'), { encrypted: true, locked: true, captures: {}, metadata: {} });
  assert.deepEqual(await cmd('recover', { ids: ['a'], pageUrl }), {});
  for (const name of ['backup', 'clearAll', 'clips', 'clipsClear']) await assert.rejects(cmd(name), /Unlock/);
  assert.equal(await save('a', 'must be ignored'), false);
  await assert.rejects(cmd('unlock', { passphrase: 'incorrect password' }), /passphrase/);
  assert.deepEqual(local.data, before);
  assert.deepEqual(session.data, {});
  await cmd('unlock', { passphrase });
  const sameSession = worker(local, session);
  assert.equal((await sameSession.cmd('history')).captures.a[0].text, 'saved before lock');
  const restarted = worker(local);
  assert.deepEqual(await restarted.cmd('vaultStatus'), { encrypted: true, locked: true });
  assert.equal(local.data.tg_locked, true);
  assert.deepEqual((await restarted.cmd('history')).captures, {});
  await restarted.cmd('unlock', { passphrase });
  assert.equal((await restarted.cmd('recover', { ids: ['a'], pageUrl })).a[0].text, 'saved before lock');
});

test('passphrase rotation and removing protection require the current passphrase', async () => {
  const { local, session, cmd, save } = worker();
  await save('a', 'survives rotation');
  await cmd('protect', { passphrase });
  const original = structuredClone(local.data.tg_vault);
  const next = 'orange autumn leaves';
  await assert.rejects(cmd('protect', { current: 'incorrect password', passphrase: next }), /passphrase/);
  assert.deepEqual(local.data.tg_vault, original);
  await cmd('protect', { current: passphrase, passphrase: next });
  assert.notEqual(local.data.tg_vault.salt, original.salt);
  await cmd('lock');
  await assert.rejects(cmd('unlock', { passphrase }), /passphrase/);
  await cmd('unlock', { passphrase: next });
  await assert.rejects(cmd('unprotect', { passphrase }), /passphrase/);
  assert.deepEqual(local.data.tg_captures, {});
  await cmd('unprotect', { passphrase: next });
  assert.equal(local.data.tg_vault, null);
  assert.deepEqual(session.data, {});
  assert.equal(local.data.tg_captures.a[0].text, 'survives rotation');
  assert.deepEqual(await cmd('vaultStatus'), { encrypted: false, locked: false });
});

test('a failed key cache write leaves a recoverable locked vault and no plaintext', async () => {
  const { local, session, cmd, save } = worker();
  await save('a', 'recoverable draft');
  const set = session.set;
  session.set = async () => { throw Error('session storage unavailable'); };
  await assert.rejects(cmd('protect', { passphrase }), /Unlock it again/);
  assert.equal(local.data.tg_locked, true);
  assert.deepEqual(local.data.tg_captures, {});
  assert.deepEqual((await cmd('history')).captures, {});
  session.set = set;
  await cmd('unlock', { passphrase });
  assert.equal((await cmd('history')).captures.a[0].text, 'recoverable draft');
});

test('pinned versions survive storage pressure and failed saves', async () => {
  const { api, cmd, save, advance } = worker();
  api.STORAGE_CONFIG.maxCapturesPerEditor = 2;
  api.STORAGE_CONFIG.maxEditorsStored = 1;
  await save('a', 'favorite');
  const version = (await cmd('history')).captures.a[0];
  await cmd('pin', { editorId: 'a', version });
  advance(1);
  await save('a', 'replaceable');
  advance(1);
  await save('a', 'latest');
  await assert.rejects(save('b', 'no free slot'), /storage limit/);
  const history = await cmd('history');
  assert.deepEqual(history.captures.a.map(v => v.text), ['favorite', 'latest']);
  assert.equal(history.captures.a[0].pinned, true);
  assert.equal(history.captures.b, undefined);
});

test('expiry respects nested site rules, pinned drafts, clips and the lock', async () => {
  const { local, cmd, save, advance } = worker();
  await cmd('protect', { passphrase });
  await save('favorite', 'keep this');
  const version = (await cmd('history')).captures.favorite[0];
  await cmd('pin', { editorId: 'favorite', version });
  await save('global', 'default rule');
  await save('temporary', 'short rule', 'https://chat.example.test/draft');
  await save('forever', 'nested override', 'https://notes.keep.example.test/draft');
  await cmd('clipAdd', { kind: 'text', value: 'clip follows default' });
  advance(4);
  const rule = { expiryDays: 7, siteExpiry: { 'example.test': 3, 'keep.example.test': 0 } };
  assert.equal(await cmd('previewExpiry', { rule }), 1);
  assert.ok((await cmd('history')).captures.temporary, 'preview preserves data');
  await local.set({ tg_settings: rule });
  assert.equal(await cmd('expire'), 1);
  assert.equal((await cmd('history')).metadata.temporary, undefined);
  await cmd('lock');
  advance(4);
  const before = structuredClone(local.data.tg_vault);
  assert.equal(await cmd('expire'), 0);
  assert.deepEqual(local.data.tg_vault, before);
  await cmd('unlock', { passphrase });
  const history = await cmd('history');
  assert.deepEqual(Object.keys(history.captures).sort(), ['favorite', 'forever']);
  assert.equal(history.captures.favorite[0].pinned, true);
  assert.deepEqual(await cmd('clips'), []);
  await cmd('pin', { editorId: 'favorite', version });
  assert.equal((await cmd('history')).captures.favorite, undefined, 'unpin applies expiry immediately');
});

test('URL minimization removes private parameters while matching the exact original page', async () => {
  const { local, cmd, save } = worker();
  const url = pageUrl + '?recipient=private#message-42';
  await save('a', 'message', url);
  assert.equal(local.data.tg_captures.a[0].pageUrl, pageUrl);
  assert.equal(local.data.tg_metadata.a.pageUrl, pageUrl);
  assert.doesNotMatch(JSON.stringify(local.data), /recipient|message-42/);
  for (const other of [pageUrl, pageUrl + '?recipient=private#other', pageUrl + '?recipient=other#message-42']) {
    assert.deepEqual(await cmd('recover', { ids: ['a'], pageUrl: other }), {});
  }
  const match = await cmd('recover', { ids: ['a'], pageUrl: url });
  assert.equal(match.a[0].text, 'message');
  assert.equal(match.a[0].pageUrl, url);
  assert.doesNotMatch(JSON.stringify(local.data), /recipient|message-42/);
});

test('updating editor metadata replaces old page keys without storing private URL details', async () => {
  const { api, local } = worker();
  const first = pageUrl + '?recipient=one#first';
  const next = pageUrl + '?recipient=two#next';
  await api.saveMetadata('a', { pageUrl: first });
  await api.saveMetadata('a', { pageUrl: next });
  await api.saveMetadata('a', { title: 'New message' });
  const metadata = local.data.tg_metadata.a;
  assert.equal(metadata.pageUrl, pageUrl);
  assert.doesNotMatch(JSON.stringify(metadata), /recipient|#first|#next/);
  assert.equal(await api.matchesPage(metadata, first), false);
  assert.equal(await api.matchesPage(metadata, next), true);
  await api.saveMetadata('a', { pageUrl });
  assert.equal(await api.matchesPage(local.data.tg_metadata.a, pageUrl), true);
  assert.equal(await api.matchesPage(local.data.tg_metadata.a, next), false);
});
