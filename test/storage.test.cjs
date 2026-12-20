const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function load(context, ...files) {
  for (const filename of files) {
    const code = readFileSync(join(__dirname, '..', filename), 'utf8');
    vm.runInContext(code, context, { filename });
  }
}

// One extension store, isolated JS globals per tab, real background listener.
// Cloned read snapshots are important: a shared object would hide lost updates.
function extension(mode = 'worker') {
  const data = { tg_settings: { captureEnabled: true, excludedSites: ['blocked.test'] } };
  let receive;
  const local = {
    async get(keys) {
      const list = keys === null ? Object.keys(data) : [keys].flat();
      return structuredClone(Object.fromEntries(list.filter(k => k in data).map(k => [k, data[k]])));
    },
    async set(patch) { Object.assign(data, structuredClone(patch)); },
  };

  function context(runtime) {
    const chrome = { storage: { local }, runtime };
    const ctx = vm.createContext({ chrome, TextEncoder, TextDecoder, URL, crypto, atob, btoa, console });
    if (mode === 'firefox') ctx.browser = chrome;
    return ctx;
  }

  const id = 'typoguard-test';
  const bg = context({ id, onMessage: { addListener(fn) { receive = fn; } } });
  if (mode === 'worker') {
    bg.importScripts = (...files) => load(bg, ...files);
    load(bg, 'background.js');
  } else {
    bg.window = bg;
    load(bg, 'settings.js', 'storage.js');
    if (mode === 'firefox') load(bg, 'background.js');
  }

  function tab(url = 'https://example.test/form') {
    if (mode === 'standalone') return bg.typoGuardStorage;
    const ctx = context({
      id,
      sendMessage: request => new Promise(resolve => {
        const handled = receive(structuredClone(request), { id, url }, resolve);
        assert.equal(handled, true);
      }),
    });
    ctx.window = ctx;
    load(ctx, 'settings.js', 'storage.js');
    return ctx.typoGuardStorage;
  }
  return { data, local, tab, config: bg.typoGuardStorage.STORAGE_CONFIG };
}

function draft(timestamp, text = 'draft', pageUrl = 'https://example.test/form') {
  return { timestamp, text, pageUrl, editorType: 'textarea' };
}

for (const mode of ['worker', 'firefox', 'standalone']) {
  test(mode + ' retains overlapping edits, ordered by edit time', async () => {
    const { data, tab } = extension(mode);
    const first = tab(), second = tab();
    await Promise.all([
      first.saveCapture('a', draft(3, 'newer')),
      second.saveCapture('b', draft(2, 'other field')),
      second.saveCapture('a', draft(1, 'older')),
    ]);
    assert.deepEqual(data.tg_captures.a.map(c => c.text), ['older', 'newer']);
    assert.equal(data.tg_captures.b[0].text, 'other field');
    assert.equal(data.tg_metadata.a.lastUpdated, 3);
    assert.equal(data.tg_metadata.b.pageUrl, draft(2).pageUrl);
  });
}

test('the writer checks the sender and current site policy', async () => {
  const { data, tab } = extension();
  for (const url of ['https://sub.blocked.test/', 'https://www.chase.com/']) {
    assert.equal(await tab(url).saveCapture('a', draft(1, 'skip', url)), false);
  }
  assert.equal(await tab('https://other.test/').saveCapture('b', draft(2)), false);
  const open = tab();
  data.tg_settings.captureEnabled = false;
  assert.equal(await open.saveCapture('c', draft(3)), false);
  assert.equal(data.tg_captures, undefined);
});

test('clearing drafts preserves settings and rejects delayed pre-clear edits', async () => {
  const { data, tab } = extension();
  const a = tab(), b = tab();
  const settings = structuredClone(data.tg_settings);
  await a.saveCapture('a', draft(1));
  await Promise.all([a.clearEditorData('a'), b.saveCapture('b', draft(2))]);
  assert.equal(data.tg_cleared.editorId, 'a');
  assert.equal(await b.saveCapture('a', draft(3)), false);
  assert.deepEqual(Object.keys(data.tg_captures), ['b']);
  assert.deepEqual(Object.keys(data.tg_metadata), ['b']);
  await assert.rejects(a.clearEditorData(null), /Invalid editor/);
  await a.clearAllData();
  assert.equal(data.tg_cleared.editorId, null);
  assert.equal(await b.saveCapture('b', draft(4)), false);
  assert.deepEqual(data.tg_captures, {});
  assert.deepEqual(data.tg_metadata, {});
  assert.deepEqual(data.tg_settings, settings);
});

test('successive clears cannot resurrect already deleted text from another tab', async () => {
  const { data, tab } = extension();
  const history = tab(), delayed = tab();
  await history.clearEditorData('first');
  await history.clearEditorData('second');
  assert.equal(await delayed.saveCapture('first', draft(1, 'erased first field')), false);
  assert.equal(await delayed.saveCapture('unrelated', draft(2)), true);
  await history.clearAllData();
  await history.clearEditorData('second');
  assert.equal(await delayed.saveCapture('unrelated', draft(3, 'erased globally')), false);
  assert.deepEqual(data.tg_captures, {});
  assert.equal(await delayed.saveCapture('first', draft(Date.now() + 1)), true);
});

test('version and editor limits prune the oldest drafts and their metadata', async () => {
  const { data, config, tab } = extension();
  config.maxEditorsStored = 2;
  const store = tab();
  await store.saveCapturesForEditor('a', Array.from({ length: 103 }, (_, i) => draft(i)));
  assert.equal(data.tg_captures.a.length, 100);
  assert.equal(data.tg_captures.a[0].timestamp, 3);
  await store.saveCapture('b', draft(1));
  await store.saveCapture('c', draft(200));
  assert.deepEqual(Object.keys(data.tg_captures), ['a', 'c']);
  assert.deepEqual(Object.keys(data.tg_metadata), ['a', 'c']);
});

test('the byte budget includes UTF-8 and metadata, and failed saves preserve history', async () => {
  const { data, config, local, tab } = extension();
  const store = tab();
  config.maxTotalSizeBytes = 1000;
  const text = '\u{1f33f}'.repeat(125);
  await store.saveCapture('a', draft(1, text));
  await store.saveCapture('b', draft(2, text));
  assert.deepEqual(Object.keys(data.tg_captures), ['b']);
  assert.deepEqual(Object.keys(data.tg_metadata), ['b']);
  const before = structuredClone(data);
  await assert.rejects(store.saveCapture('b', draft(3, text.repeat(3))), /limit/);
  const set = local.set;
  local.set = async () => { throw new Error('write failed'); };
  await assert.rejects(store.saveCapture('b', draft(4)), /write failed/);
  assert.deepEqual(data, before);
  local.set = set;
  assert.equal(await store.saveCapture('c', draft(5)), true);
});
