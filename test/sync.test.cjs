const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const phrase = 'violet trees in a secret garden';
const pin = (text, timestamp = 123) => ({ text, timestamp, site: 'example.test' });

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

// Independent sessions and local stores, one simulated browser account.
// Use the real vault functions and Web Crypto for encryption and decryption.
function device(sync, local = area(), session = area()) {
  const context = vm.createContext({
    chrome: { storage: { local, session, sync } },
    crypto: webcrypto, TextEncoder, TextDecoder, atob, btoa,
  });
  for (const filename of ['vault.js', 'sync.js']) {
    vm.runInContext(readFileSync(join(__dirname, '..', filename), 'utf8'), context, { filename });
  }
  return { api: context.tgSync, local, session };
}

test('sync requires explicit consent, session storage and a separate passphrase', async () => {
  const cloud = area();
  const { api } = device(cloud);
  assert.equal((await api.status()).enabled, false);
  assert.equal((await api.publish([pin('not synced')])).ready, false);
  assert.equal((await api.list()).length, 0);
  await assert.rejects(api.enable([], 'too short'), /12 characters/);
  const unsupported = device(cloud, area(), null).api;
  assert.equal((await unsupported.status()).supported, false);
  await assert.rejects(unsupported.enable([], phrase), /does not support/);
  assert.deepEqual(cloud.data, {});
});

test('multiple devices share only encrypted pin snapshots and remove their own pins', async () => {
  const cloud = area();
  const a = device(cloud), b = device(cloud), c = device(cloud);
  const long = pin('private message 🌿 '.repeat(950));
  const first = await a.api.enable([{ ...long, pageUrl: 'https://example.test/hidden' }], phrase);
  assert.equal(first.ready, true);
  assert.ok(Object.keys(cloud.data).length > 2, 'large pin split into multiple items');
  for (const [key, value] of Object.entries(cloud.data)) {
    assert.ok(Buffer.byteLength(key + JSON.stringify(value)) <= 8192);
  }
  const stored = JSON.stringify([cloud.data, a.local.data]);
  for (const secret of [phrase, 'private message', long.site, 'hidden', a.session.data.tg_sync_key]) {
    assert.equal(stored.includes(secret), false);
  }
  assert.deepEqual(Object.keys(a.session.data), ['tg_sync_key']);

  const second = await b.api.enable([pin('second')], phrase);
  await c.api.enable([], phrase);
  const peers = structuredClone(await c.api.list());
  assert.deepEqual(peers.find(p => p.deviceId === first.deviceId).pins, [long]);
  assert.deepEqual(peers.find(p => p.deviceId === second.deviceId).pins, [pin('second')]);
  assert.equal((await a.api.list()).length, 1);

  await a.api.publish([pin('replacement')]);
  assert.deepEqual(structuredClone((await b.api.list())[0].pins), [pin('replacement')]);
  assert.equal(Object.keys(cloud.data).filter(k => k.includes(first.deviceId)).length, 1);
  await a.api.publish([]);
  assert.equal((await b.api.list()).length, 0);
  await Promise.all([b.api.publish([pin('queued')]), b.api.disable()]);
  assert.equal((await a.api.list()).length, 0);
  assert.deepEqual(b.session.data, {});
  assert.equal(Object.keys(cloud.data).some(k => k.includes(second.deviceId)), false);
  await a.api.disable();
  await c.api.disable();
  assert.deepEqual(cloud.data, {});
});

test('wrong keys and locked sessions cannot overwrite existing pins', async () => {
  const cloud = area();
  const a = device(cloud);
  await a.api.enable([pin('preserve')], phrase);
  const before = structuredClone(cloud.data);
  const b = device(cloud);
  await assert.rejects(b.api.enable([pin('wrong')], 'some other passphrase'), /same sync passphrase/);
  assert.deepEqual(b.session.data, {});
  const reopened = device(cloud, a.local);
  assert.equal((await reopened.api.status()).enabled, true);
  assert.equal((await reopened.api.status()).ready, false);
  await reopened.api.publish([pin('locked')]);
  assert.deepEqual(cloud.data, before);
  assert.equal((await reopened.api.enable([pin('preserve')], phrase)).ready, true);
  assert.deepEqual(cloud.data, before, 'identical pins need no sync write');
});

test('a group created during first-time setup is joined instead of replaced', async () => {
  const cloud = area();
  const a = device(cloud), b = device(cloud);
  await Promise.all([
    a.api.enable([pin('first')], phrase),
    b.api.enable([pin('second')], phrase),
  ]);
  assert.deepEqual(structuredClone((await a.api.list())[0].pins), [pin('second')]);
  assert.deepEqual(structuredClone((await b.api.list())[0].pins), [pin('first')]);
});

test('quota and malformed pins fail without sacrificing the previous snapshot', async () => {
  const cloud = area();
  const { api } = device(cloud);
  await api.enable([pin('previous')], phrase);
  const before = structuredClone(cloud.data);
  await assert.rejects(api.publish([pin('🌿'.repeat(6000))]), /22 KiB/);
  await assert.rejects(api.publish([{ ...pin('draft'), site: 'bad.test/path' }]), /invalid data/);
  cloud.QUOTA_BYTES = 1000;
  await assert.rejects(api.publish([pin('a'.repeat(2000))]), /storage is full/);
  assert.deepEqual(cloud.data, before);
  assert.match((await api.status()).lastError, /storage is full/);
  delete cloud.QUOTA_BYTES;
  assert.equal((await api.publish([pin('retry')])).lastError, '');
});

test('missing parts never expose partial drafts, and failed removal can be retried', async () => {
  const cloud = area();
  const a = device(cloud), b = device(cloud);
  const pinA = pin('a'.repeat(10000));
  await a.api.enable([pinA], phrase);
  await b.api.enable([], phrase);
  const tail = Object.keys(cloud.data).find(k => k.endsWith('_1'));
  const part = cloud.data[tail];
  delete cloud.data[tail];
  await assert.rejects(b.api.list(), /incomplete/);
  cloud.data[tail] = part;
  assert.deepEqual(structuredClone((await b.api.list())[0].pins), [pinA]);
  assert.equal((await b.api.status()).lastError, '');
  const remove = cloud.remove;
  cloud.remove = async () => { throw Error('private browser error'); };
  await assert.rejects(a.api.publish([pin('short')]), /could not finish/);
  assert.ok(cloud.data[tail]);
  cloud.remove = remove;
  await a.api.publish([pin('short')]);
  assert.equal(cloud.data[tail], undefined);
  cloud.remove = async () => { throw Error('private browser error'); };
  await assert.rejects(a.api.disable(), /could not finish/);
  assert.equal((await a.api.status()).enabled, false);
  assert.deepEqual(a.session.data, {});
  assert.equal(JSON.stringify(a.local.data).includes('private browser error'), false);
  cloud.remove = remove;
  await a.api.disable();
  assert.equal((await b.api.list()).length, 0);
});
