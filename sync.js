// Optional pinned-draft sync. Loaded only in the extension background context.
// Each device owns one encrypted snapshot. Updating it cannot replace a peer's
// pins. Only the public group salt, an encrypted check and chunk framing travel
// outside the ciphertext. The derived sync key lives in storage.session only.
(() => {
  const { local, session, sync } = globalThis.browser?.storage || chrome.storage;
  const GROUP = 'tg_pins_v1_group';
  const OPTIONS = 'tg_sync_options';
  const KEY = 'tg_sync_key';
  const PREFIX = 'tg_pins_v1_device_';
  const MAX_BYTES = 22 * 1024; // UTF-8 JSON of this device's pins, before encryption
  const CHUNK = 7000; // base64 characters, leaving room for keys and framing
  const MAX_PARTS = 5;
  const encoder = new TextEncoder();
  const size = value => encoder.encode(JSON.stringify(value)).length;
  const slot = (id, n) => PREFIX + id + '_' + n;
  const supported = !!(session && sync);
  class SyncError extends Error {}

  async function options() {
    return (await local.get(OPTIONS))[OPTIONS] || {};
  }

  async function status() {
    const opts = await options();
    const ready = !!(supported && opts.enabled && (await session.get(KEY))[KEY]);
    return {
      supported, enabled: !!opts.enabled, ready, deviceId: opts.deviceId || null,
      lastPublished: opts.lastPublished || null, lastError: opts.lastError || '',
    };
  }

  function checkPins(pins) {
    if (!Array.isArray(pins)) throw new SyncError('Expected a list of pinned drafts.');
    // Explicit allowlist: editor IDs, page paths and other local metadata stay local.
    const clean = pins.map(pin => {
      if (!pin || typeof pin.text !== 'string' || !pin.text || !Number.isFinite(pin.timestamp)
          || typeof pin.site !== 'string' || /[\s\\/?#@]/.test(pin.site)) {
        throw new SyncError('A pinned draft has invalid data.');
      }
      return { text: pin.text, timestamp: pin.timestamp, site: pin.site };
    });
    if (size(clean) > MAX_BYTES) {
      throw new SyncError('Pinned drafts exceed 22 KiB on this device. Unpin some drafts and retry.');
    }
    return clean;
  }

  function deviceIds(items) {
    return Object.keys(items).filter(k => k.startsWith(PREFIX) && k.endsWith('_0'))
      .map(k => k.slice(PREFIX.length, -2));
  }

  async function readDevice(items, id, key) {
    const header = items[slot(id, 0)];
    if (!header || header.count === 0) return null;
    try {
      const { count, iv } = header;
      if (!Number.isInteger(count) || count < 1 || count > MAX_PARTS) throw Error();
      const parts = Array.from({ length: count }, (_, i) => i === 0 ? header.first : items[slot(id, i)]);
      if (parts.some(part => typeof part !== 'string' || part.length > CHUNK)) throw Error();
      const decrypted = await tgVault.open({ iv, ciphertext: parts.join('') }, key);
      if (decrypted.deviceId !== id || !Number.isFinite(decrypted.updatedAt)) throw Error();
      return { deviceId: id, updatedAt: decrypted.updatedAt, pins: checkPins(decrypted.pins) };
    } catch {
      // A browser can deliver one part before the others. Never return a partial draft.
      throw new SyncError('A synced draft is incomplete or unreadable. Try again after browser sync finishes.');
    }
  }

  function checkQuota(items) {
    const names = Object.keys(items);
    const sizes = names.map(k => encoder.encode(k).length + size(items[k]));
    if (names.length > (sync.MAX_ITEMS || 512) ||
        sizes.some(n => n > (sync.QUOTA_BYTES_PER_ITEM || 8192)) ||
        sizes.reduce((a, b) => a + b, 0) > (sync.QUOTA_BYTES || 102400)) {
      throw new SyncError('Browser sync storage is full. Unpin some drafts and retry.');
    }
  }

  async function verify(group, key) {
    try {
      const check = await tgVault.open(group.check, key);
      if (check.purpose !== GROUP || check.salt !== group.salt) throw Error();
    } catch {
      throw new SyncError('Enter the same sync passphrase as on your other devices.');
    }
  }

  async function send(items, group, key, id, pins) {
    const updatedAt = Date.now();
    const patch = {};
    if (!items[GROUP]) patch[GROUP] = group;
    const current = await readDevice(items, id, key);
    // Re-opening the library or unlocking again need not spend a sync write.
    // Still retry any obsolete-part cleanup that previously failed.
    const existing = items[slot(id, 0)];
    if (existing && JSON.stringify(current?.pins || []) === JSON.stringify(pins)) {
      const stale = Object.keys(items).filter(k => k.startsWith(PREFIX + id + '_') &&
        Number(k.split('_').at(-1)) >= Math.max(existing.count, 1));
      if (stale.length) await sync.remove(stale);
      return current?.updatedAt || (await options()).lastPublished || updatedAt;
    }
    let count = 0;
    if (pins.length) {
      const { iv, ciphertext } = await tgVault.seal({ deviceId: id, updatedAt, pins }, key);
      count = Math.ceil(ciphertext.length / CHUNK);
      if (count > MAX_PARTS) throw new SyncError('Too much pinned text for this device.');
      patch[slot(id, 0)] = { count, iv, first: ciphertext.slice(0, CHUNK) };
      for (let i = 1; i < count; i++) patch[slot(id, i)] = ciphertext.slice(i * CHUNK, (i + 1) * CHUNK);
    } else {
      // Retain registration so another device cannot reset this group's salt.
      patch[slot(id, 0)] = { count: 0 };
    }
    // Another device can finish first-time setup while we derive and encrypt.
    // Join its group rather than overwriting the newly visible salt.
    if (!items[GROUP] && (await sync.get(GROUP))[GROUP]) return null;
    const obsolete = Object.keys(items).filter(k => k.startsWith(PREFIX + id + '_') && !(k in patch));
    checkQuota({ ...items, ...patch });
    await sync.set(patch);
    if (obsolete.length) await sync.remove(obsolete);
    return updatedAt;
  }

  async function enable(pins, passphrase, retry = true) {
    if (!supported) throw new SyncError('This browser does not support encrypted pin sync.');
    if (typeof passphrase !== 'string' || Array.from(passphrase.trim()).length < 12) {
      throw new SyncError('Use a sync passphrase of at least 12 characters.');
    }
    const clean = checkPins(pins);
    const opts = await options();
    const id = opts.deviceId || crypto.randomUUID();
    const items = await sync.get(null);
    const peers = deviceIds(items);
    let group = items[GROUP];
    if (!group && peers.length) throw new SyncError('Waiting for browser sync to finish. Please retry.');
    const salt = group ? group.salt : tgVault.salt();
    const key = await tgVault.derive(passphrase, salt);
    if (group) {
      await verify(group, key);
      for (const peer of peers) if (peer !== id) await readDevice(items, peer, key);
    } else {
      group = { salt, check: await tgVault.seal({ purpose: GROUP, salt }, key) };
    }
    // Keep our own ID available for cleanup even if publishing is interrupted.
    if (!opts.deviceId) await local.set({ [OPTIONS]: { ...opts, deviceId: id } });
    const lastPublished = await send(items, group, key, id, clean);
    if (!lastPublished) {
      if (retry) return enable(pins, passphrase, false);
      throw new SyncError('Another device is starting sync. Please retry in a moment.');
    }
    await session.set({ [KEY]: key });
    await local.set({ [OPTIONS]: { enabled: true, deviceId: id, lastPublished } });
    return status();
  }

  async function unlocked() {
    const opts = await options();
    if (!opts.enabled || !supported) return null;
    const key = (await session.get(KEY))[KEY];
    if (!key) return null;
    const items = await sync.get(null);
    try {
      await verify(items[GROUP], key);
    } catch (err) {
      await session.remove(KEY);
      throw err;
    }
    return { opts, key, items };
  }

  async function publish(pins) {
    const active = await unlocked();
    if (!active) return status();
    const { opts, key, items } = active;
    const lastPublished = await send(items, items[GROUP], key, opts.deviceId, checkPins(pins));
    await local.set({ [OPTIONS]: { ...opts, lastPublished, lastError: '', listFailed: false } });
    return status();
  }

  async function list() {
    const active = await unlocked();
    if (!active) return [];
    const { opts, key, items } = active;
    const snapshots = [];
    for (const id of deviceIds(items)) {
      if (id === opts.deviceId) continue;
      const snapshot = await readDevice(items, id, key);
      if (snapshot) snapshots.push(snapshot);
    }
    if (opts.listFailed) {
      await local.set({ [OPTIONS]: { ...opts, lastError: '', listFailed: false } });
    }
    return snapshots.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function disable() {
    const { deviceId } = await options();
    // Stop future writes even if the browser cannot remove the remote copy yet.
    await local.set({ [OPTIONS]: { deviceId: deviceId || null, enabled: false } });
    if (session) await session.remove(KEY);
    if (deviceId) {
      if (!sync) throw new SyncError('Browser sync is unavailable. Retry removal when it returns.');
      const items = await sync.get(null);
      const owned = Object.keys(items).filter(k => k.startsWith(PREFIX + deviceId + '_'));
      if (owned.length) {
        if (!deviceIds(items).some(id => id !== deviceId)) owned.push(GROUP);
        await sync.remove(owned);
      }
    }
    return status();
  }

  // Serialize pin updates with enable/disable so a delayed publish cannot
  // recreate a snapshot after removal. Never persist raw browser error text.
  let queue = Promise.resolve();
  const serial = action => (...args) => {
    const pending = queue.then(() => action(...args)).catch(async error => {
      const lastError = error instanceof SyncError ? error.message
        : 'Browser sync could not finish. Check browser sync settings and retry.';
      const opts = await options();
      if (opts.lastError !== lastError || opts.listFailed !== (action === list)) {
        await local.set({ [OPTIONS]: { ...opts, lastError, listFailed: action === list } });
      }
      throw new Error(lastError);
    });
    queue = pending.catch(() => {});
    return pending;
  };

  globalThis.tgSync = {
    status, enable: serial(enable), publish: serial(publish), list: serial(list), disable: serial(disable),
  };
})();
