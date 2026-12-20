// Draft and clip storage. The extension worker serializes all read/modify/write
// operations, including encryption transitions and expiry. Content scripts only
// ask for recovery candidates belonging to their own page.
(() => {
  const api = globalThis.browser?.storage?.local ? globalThis.browser : chrome;
  const { local, session } = api.storage;
  const STORAGE_KEYS = {
    captures: 'tg_captures', metadata: 'tg_metadata', settings: 'tg_settings',
    cleared: 'tg_cleared', clips: 'tg_clips', vault: 'tg_vault', locked: 'tg_locked',
    revision: 'tg_revision',
  };
  const STORAGE_CONFIG = {
    maxCapturesPerEditor: 100, maxEditorsStored: 500, maxTotalSizeBytes: 5 * 1024 * 1024,
    maxClipBytes: 1800 * 1024, maxClips: 100,
  };
  const encoder = new TextEncoder();
  const bytes = value => encoder.encode(JSON.stringify(value)).length;
  const savedKey = 'tg_vault_key';
  // More than one clear can be queued ahead of a delayed edit. Keep the
  // earlier per-field barriers in the live worker, without persisting a
  // list of deleted fields or their page details in the user profile.
  const recentClears = new Map();
  function clearedAllAt(marker) {
    return (marker?.editorId === null ? marker.timestamp : marker?.allAt) || 0;
  }

  async function pageKey(url) {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(url));
    return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  }
  async function matchesPage(entry, url) {
    if (!url || !entry?.pageUrl) return false;
    return entry.pageKey ? entry.pageKey === await pageKey(url) : entry.pageUrl === url;
  }
  async function minimizeUrl(entry) {
    if (!entry.pageUrl || entry.pageKey) return entry;
    const url = new URL(entry.pageUrl);
    const path = url.origin + url.pathname;
    if (path === entry.pageUrl) return entry;
    return { ...entry, pageUrl: path, pageKey: await pageKey(entry.pageUrl) };
  }
  function authorized(entry, settings, sender) {
    if (settings.captureEnabled === false) return false;
    if (!entry.pageUrl) return !sender;
    const page = new URL(entry.pageUrl);
    if (!['http:', 'https:'].includes(page.protocol)) return false;
    if (sender && new URL(sender.url || sender.tab?.url).origin !== page.origin) return false;
    return !globalThis.tgSiteAllowed || globalThis.tgSiteAllowed(settings, page.hostname);
  }
  function host(entry) {
    try { return new URL(entry.pageUrl).hostname; } catch { return ''; }
  }
  function pins(history) {
    return Object.values(history.captures).flat().filter(v => v.pinned)
      .map(v => ({ text: v.text, timestamp: v.timestamp, site: host(v) }));
  }
  function removeField(data, id) {
    delete data.captures[id];
    delete data.metadata[id];
  }
  function refreshMetadata(data, id) {
    const latest = data.captures[id]?.at(-1);
    if (!latest) return removeField(data, id);
    data.metadata[id] = { ...data.metadata[id], pageUrl: latest.pageUrl,
      editorType: latest.editorType, lastUpdated: latest.timestamp };
  }
  function expire(data, settings) {
    const now = Date.now();
    let count = 0;
    function keep(entry) {
      const days = globalThis.tgExpiryDays && entry.pageUrl
        ? globalThis.tgExpiryDays(settings, host(entry)) : Number(settings.expiryDays);
      if (entry.pinned || !(days > 0) || entry.timestamp >= now - days * 86400000) return true;
      count++;
      return false;
    }
    for (const [id, versions] of Object.entries(data.captures)) {
      const remaining = versions.filter(keep);
      if (remaining.length === versions.length) continue;
      data.captures[id] = remaining;
      refreshMetadata(data, id);
    }
    data.clips = data.clips.filter(keep);
    return count;
  }

  // Pinned versions survive expiry and pressure. If only pins remain, fail the
  // new write instead of silently deleting a favorite or reporting a false save.
  function trimHistory(data) {
    const { captures, metadata } = data;
    const ids = [...new Set([...Object.keys(captures), ...Object.keys(metadata)])];
    const updated = id => captures[id]?.at(-1)?.timestamp ?? metadata[id]?.lastUpdated ?? 0;
    const pinned = id => captures[id]?.some(v => v.pinned) || false;
    ids.sort((a, b) => Number(pinned(b)) - Number(pinned(a)) || updated(b) - updated(a));
    for (const id of ids.splice(STORAGE_CONFIG.maxEditorsStored)) {
      if (pinned(id)) throw Error('Unpin a draft to free space.');
      removeField(data, id);
    }
    for (const id of ids) {
      const versions = captures[id];
      if (!versions) continue;
      let over = versions.length - STORAGE_CONFIG.maxCapturesPerEditor;
      if (over > 0) {
        captures[id] = versions.filter(v => {
          if (v.pinned || over <= 0) return true;
          over--;
          return false;
        });
        if (over > 0) throw Error('Unpin a version to free space.');
        refreshMetadata(data, id);
      }
    }
    let excess = bytes({ tg_captures: captures, tg_metadata: metadata }) - STORAGE_CONFIG.maxTotalSizeBytes;
    if (excess <= 0) return;
    const candidates = ids.flatMap(id => captures[id]?.length
      ? captures[id].filter(v => !v.pinned).map(v => ({ id, v, time: v.timestamp }))
      : [{ id, time: updated(id) }]);
    candidates.sort((a,b) => a.time - b.time);
    for (const { id, v } of candidates) {
      if (excess <= 0) break;
      if (captures[id]?.length > 1) {
        excess -= bytes(v) + 1;
        captures[id].splice(captures[id].indexOf(v), 1);
        refreshMetadata(data, id);
      } else {
        for (const map of [captures, metadata]) {
          if (Object.hasOwn(map, id)) {
            excess -= bytes({ [id]: map[id] }) - 2 + Number(Object.keys(map).length > 1);
          }
        }
        removeField(data, id);
      }
    }
    if (bytes({ tg_captures: captures, tg_metadata: metadata }) > STORAGE_CONFIG.maxTotalSizeBytes) {
      throw Error('Draft exceeds the storage limit. Unpin or export some drafts.');
    }
  }

  function validId(id) {
    if (typeof id !== 'string' || !id || id in Object.prototype) throw Error('Invalid editor ID');
  }
  async function sessionKey() {
    return session ? (await session.get(savedKey))[savedKey] : null;
  }
  function validatePassword(value) {
    if (typeof value !== 'string' || value.trim().length < 12) throw Error('Use at least 12 characters.');
  }
  async function commit(state, data, key, extra = {}) {
    const changes = { tg_revision: (state.tg_revision || 0) + 1, ...extra };
    if (state.tg_vault) {
      if (!key) throw Error('Unlock koggguard first.');
      changes.tg_vault = { version: 1, salt: state.tg_vault.salt, ...await tgVault.seal(data, key) };
      // Replace old plaintext in the same write as the encrypted snapshot.
      changes.tg_captures = {};
      changes.tg_metadata = {};
      changes.tg_clips = [];
    } else {
      changes.tg_captures = data.captures;
      changes.tg_metadata = data.metadata;
      changes.tg_clips = data.clips;
    }
    await local.set(changes);
    state.tg_revision = changes.tg_revision;
  }
  async function republish(data) {
    if (!globalThis.tgSync || !api.storage.sync) return;
    try {
      const status = await tgSync.status();
      if (status.enabled && status.ready) await tgSync.publish(pins(data));
    } catch {
      // The local write has already succeeded. Sync exposes its own error.
      console.warn('koggguard could not update synced pins. Open Library to retry.');
    }
  }
  async function applyWrite(request, sender) {
    const { operation, editorId: id } = request;
    const state = await local.get(Object.values(STORAGE_KEYS));
    const settings = state.tg_settings || {};
    const encrypted = !!state.tg_vault;
    let key = encrypted ? await sessionKey() : null;
    const locked = encrypted && !key;
    const revision = (state.tg_revision || 0) + 1;
    if (operation === 'vaultStatus') {
      if (locked !== !!state.tg_locked) await local.set({ tg_locked: locked, tg_revision: revision });
      return { encrypted, locked };
    }
    if (operation === 'lock') {
      if (!encrypted) throw Error('Create a vault first.');
      await session.remove([savedKey, 'tg_sync_key']);
      await local.set({ tg_locked: true, tg_revision: revision });
      return true;
    }
    if (operation === 'unlock') {
      if (!encrypted) throw Error('No encrypted vault.');
      key = await tgVault.derive(request.passphrase, state.tg_vault.salt);
    } else if (locked) {
      if (operation === 'history') return { captures: {}, metadata: {}, encrypted, locked };
      if (operation === 'recover') return {};
      if (operation === 'expire') return 0;
      if (operation === 'save') return false;
      throw Error('Unlock koggguard first.');
    }
    const data = encrypted ? await tgVault.open(state.tg_vault, key) :
      { captures: state.tg_captures || {}, metadata: state.tg_metadata || {}, clips: state.tg_clips || [] };
    const { captures, metadata } = data;
    const removed = expire(data, settings);

    if (operation === 'unlock') {
      await session.set({ [savedKey]: key });
      if (removed) await commit(state, data, key, { tg_locked: false });
      else await local.set({ tg_locked: false, tg_revision: revision });
      return true;
    }
    if (operation === 'protect') {
      if (!session) throw Error('This browser does not support session keys.');
      validatePassword(request.passphrase);
      if (encrypted) {
        const current = await tgVault.derive(request.current, state.tg_vault.salt);
        await tgVault.open(state.tg_vault, current);
      }
      const salt = tgVault.salt();
      const newKey = await tgVault.derive(request.passphrase, salt);
      state.tg_vault = { salt };
      await commit(state, data, newKey, { tg_locked: false });
      try { await session.set({ [savedKey]: newKey }); }
      catch {
        await session.remove(savedKey);
        await local.set({ tg_locked: true, tg_revision: revision + 1 });
        throw Error('Vault created. Unlock it again to resume saving.');
      }
      return true;
    }
    if (operation === 'unprotect') {
      if (!encrypted) throw Error('No encrypted vault.');
      await tgVault.open(state.tg_vault, await tgVault.derive(request.passphrase, state.tg_vault.salt));
      state.tg_vault = null;
      await commit(state, data, null, { tg_vault: null, tg_locked: false });
      await session.remove(savedKey);
      return true;
    }

    if (removed) await commit(state, data, key);
    if (operation === 'expire') return removed;
    if (operation === 'previewExpiry') return expire(data, { ...settings, ...request.rule });
    if (operation === 'history') return { captures, metadata, encrypted, locked };
    if (operation === 'backup') return { ...data, format: 'typoguard-v1', created: Date.now() };
    if (operation === 'recover') {
      const result = {};
      if (!authorized({ pageUrl: request.pageUrl }, settings, sender)) return result;
      for (const editorId of request.ids) {
        const latest = captures[editorId]?.at(-1);
        if (latest && !latest.copyOnly && await matchesPage(latest, request.pageUrl)) {
          result[editorId] = [{ ...latest, pageUrl: request.pageUrl }];
        }
      }
      return result;
    }
    if (operation === 'syncStatus') return tgSync.status();
    if (operation === 'syncEnable') {
      validatePassword(request.passphrase);
      return tgSync.enable(pins(data), request.passphrase);
    }
    if (operation === 'syncDisable') return tgSync.disable();
    if (operation === 'syncPublish') return tgSync.publish(pins(data));
    if (operation === 'syncList') return tgSync.list();

    if (operation === 'clips') return data.clips;
    if (operation === 'clipAdd') {
      const { kind, value } = request;
      if (typeof value !== 'string' || !value.trim()) throw Error('Paste some text or an image.');
      if (kind !== 'text' && !(kind === 'image' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value))) {
        throw Error('Unsupported clipboard format.');
      }
      const clip = { id: crypto.randomUUID(), kind, value, timestamp: Date.now() };
      data.clips = [clip, ...data.clips.filter(c => c.value !== value)];
      if (data.clips.length > STORAGE_CONFIG.maxClips || bytes(data.clips) > STORAGE_CONFIG.maxClipBytes) {
        throw Error('Clip library is full. Remove a clip or use a smaller image.');
      }
      await commit(state, data, key);
      return clip.id;
    }
    if (operation === 'clipDelete' || operation === 'clipsClear') {
      data.clips = operation === 'clipsClear' ? [] : data.clips.filter(c => c.id !== request.id);
      await commit(state, data, key);
      return true;
    }
    if (operation !== 'clearAll') validId(id);
    if (operation === 'clearAll' || operation === 'clear') {
      if (operation === 'clearAll') {
        data.captures = {};
        data.metadata = {};
      } else removeField(data, id);
      const marker = { editorId: operation === 'clearAll' ? null : id, timestamp: Date.now() };
      const previous = state.tg_cleared;
      if (marker.editorId !== null && clearedAllAt(previous)) marker.allAt = clearedAllAt(previous);
      await commit(state, data, key, { tg_cleared: marker });
      if (marker.editorId === null) recentClears.clear();
      else if (previous?.editorId != null) {
        recentClears.delete(previous.editorId);
        recentClears.set(previous.editorId, previous.timestamp);
        if (recentClears.size > STORAGE_CONFIG.maxEditorsStored) recentClears.delete(recentClears.keys().next().value);
      }
      await republish(data);
      return true;
    }
    if (operation === 'pin') {
      const wanted = request.version;
      const version = captures[id]?.find(v => v.timestamp === wanted.timestamp && v.text === wanted.text &&
        v.pageUrl === wanted.pageUrl && v.sequence === wanted.sequence);
      if (!version) throw Error('That version has left History.');
      version.pinned = !version.pinned;
      const pinned = version.pinned;
      if (!pinned) expire(data, settings);
      trimHistory(data);
      await commit(state, data, key);
      await republish(data);
      return pinned;
    }
    if (operation === 'save') {
      const { entries } = request;
      if (!Array.isArray(entries) || !entries.length) return false;
      const cleared = state.tg_cleared;
      const barrier = Math.max(clearedAllAt(cleared), recentClears.get(id) || 0,
        cleared?.editorId === id ? cleared.timestamp : 0);
      for (const entry of entries) {
        if (!authorized(entry, settings, sender) || typeof entry.text !== 'string' || !entry.text.trim()) return false;
        if (!Number.isFinite(entry.timestamp) || entry.timestamp < barrier) return false;
      }
      const normalized = await Promise.all(entries.map(minimizeUrl));
      const last = normalized.at(-1);
      const prior = captures[id]?.at(-1);
      if (normalized.length === 1 && prior && prior.text === last.text && prior.pageKey === last.pageKey &&
          prior.pageUrl === last.pageUrl && prior.copyOnly === last.copyOnly) return true;
      captures[id] = [...(captures[id] || []), ...normalized].sort((a,b) => a.timestamp - b.timestamp);
      metadata[id] = { ...metadata[id], ...request.metadata };
      refreshMetadata(data, id);
      trimHistory(data);
      if (!captures[id]?.includes(last)) throw Error('Draft could not be retained within the storage limit.');
    } else if (operation === 'metadata') {
      const details = { ...metadata[id], ...request.metadata, lastUpdated: Date.now() };
      if (!authorized(details, settings, sender)) return false;
      if (Object.hasOwn(request.metadata, 'pageUrl')) delete details.pageKey;
      metadata[id] = await minimizeUrl(details);
      trimHistory(data);
    } else throw Error('Unknown draft operation');
    await commit(state, data, key);
    return true;
  }

  let queue = Promise.resolve();
  function enqueueWrite(request, sender) {
    const pending = queue.then(() => applyWrite(request, sender));
    queue = pending.catch(() => {});
    return pending;
  }
  async function write(request) {
    if (!api.runtime?.sendMessage) return enqueueWrite(request);
    const response = await api.runtime.sendMessage({ action: 'typoguard-storage', ...request });
    if (!response?.ok) throw Error(response?.error || 'Draft storage is unavailable');
    return response.result;
  }
  const getHistory = () => write({ operation: 'history' });
  const loadCaptures = async () => (await getHistory()).captures;
  const loadMetadata = async () => (await getHistory()).metadata;
  globalThis.typoGuardStorage = {
    loadCaptures, loadMetadata, getHistory, matchesPage,
    getCapturesForEditor: async id => (await loadCaptures())[id] || [],
    async getStorageStats() {
      const {captures, metadata} = await getHistory();
      const editorCount = Object.keys(captures).length;
      return { editorCount, itemCount: editorCount + Object.keys(metadata).length,
        usedBytes: bytes({tg_captures:captures,tg_metadata:metadata}), totalBytes: STORAGE_CONFIG.maxTotalSizeBytes };
    },
    getRecoveryCandidates: ids => write({ operation: 'recover', ids, pageUrl: location.href }),
    vaultStatus: () => write({ operation: 'vaultStatus' }),
    togglePin: (editorId, version) => write({operation: 'pin', editorId, version}),
    saveCapture: (editorId, entry, metadata = {}) => write({ operation:'save', editorId, entries:[entry], metadata }),
    saveCapturesForEditor: (editorId, entries) => write({ operation: 'save', editorId, entries }),
    saveMetadata: (editorId, metadata) => write({ operation: 'metadata', editorId, metadata }),
    clearEditorData: editorId => write({ operation: 'clear', editorId }),
    clearAllData: () => write({ operation: 'clearAll' }),
    command: (operation, params = {}) => write({ ...params, operation }),
    enqueueWrite, STORAGE_KEYS, STORAGE_CONFIG,
  };
})();
