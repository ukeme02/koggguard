(() => {
  const el = id => document.getElementById(id);
  const settings = window.typoGuardSettings;
  const storage = window.typoGuardStorage;
  const command = storage.command;
  const human = time => new Date(time).toLocaleString();
  const size = value => new TextEncoder().encode(JSON.stringify(value)).length;
  let vault = { locked: true };
  let clips = [];
  let pendingImage = '';
  let generation = 0;
  let timer;
  const route = () => ['clips', 'privacy', 'vault', 'sync'].includes(location.hash.slice(1))
    ? location.hash.slice(1) : 'clips';
  function notify(text, error = false) {
    clearTimeout(timer);
    const node = el('notice');
    node.hidden = !text;
    node.textContent = text;
    node.classList.toggle('error', error);
    if (!error && text) timer = setTimeout(() => { node.hidden = true; }, 5500);
  }
  function handle(error) { notify(error.message || 'Could not finish that action.', true); }
  // Keep the finish local and independent of vault and capture preferences.
  const reduceGlass = matchMedia('(prefers-reduced-transparency: reduce)');
  function applySurface(value) {
    const mode = ['glass', 'solid'].includes(value) ? value : 'system';
    document.documentElement.dataset.surface = mode === 'system' ? (reduceGlass.matches ? 'solid' : 'glass') : mode;
    el('surface').value = mode;
  }
  reduceGlass.addEventListener('change', () => applySurface(el('surface').value));
  chrome.storage.local.get('tg_surface').then(data => applySurface(data.tg_surface)).catch(handle);
  el('surface').addEventListener('change', async event => {
    const before = document.documentElement.dataset.surface;
    const value = event.target.value;
    applySurface(value);
    try { await chrome.storage.local.set({tg_surface: value}); }
    catch { applySurface(before); notify('Could not save the appearance setting.', true); }
  });
  function listen(node, event, callback) {
    node.addEventListener(event, async e => {
      try { await callback(e); } catch (error) { handle(error); }
    });
  }
  function click(id, callback) { listen(el(id), 'click', callback); }
  function form(id, callback) {
    const node = el(id);
    listen(node, 'submit', async event => {
      event.preventDefault();
      const args = Object.fromEntries(new FormData(node));
      if (args.repeat !== undefined && args.passphrase !== args.repeat) throw Error('The passphrases must match.');
      const submit = node.querySelector('button');
      submit.disabled = true;
      try { await callback(args); }
      finally {
        for (const field of node.querySelectorAll('input[type="password"]')) field.value = '';
        submit.disabled = false;
      }
    });
  }
  function add(parent, tag, text, cls) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    parent.append(node);
    return node;
  }
  function button(parent, text, action, cls = 'secondary') {
    const node = add(parent, 'button', text, cls);
    listen(node, 'click', action);
  }
  function resetClip() {
    el('clipText').value = '';
    el('clipText').hidden = false;
    el('preview').hidden = el('cancelClip').hidden = true;
    el('preview').removeAttribute('src');
    el('imageFile').value = '';
    pendingImage = '';
  }
  function forget() {
    clips = [];
    resetClip();
    for (const id of ['backupItems', 'peers', 'clipList', 'pinBudget']) el(id).replaceChildren();
    el('clipSearch').value = '';
    for (const node of document.querySelectorAll('form')) node.reset();
    for (const details of document.querySelectorAll('details')) details.open = false;
  }
  async function display() {
    const token = ++generation;
    const result = await storage.vaultStatus();
    if (generation !== token) return;
    vault = result;
    const active = vault.locked ? 'locked' : route();
    if (vault.locked) forget();
    for (const section of document.querySelectorAll('section')) section.hidden = section.id !== active;
    for (const link of document.querySelectorAll('nav a')) {
      if (link.hash === '#' + active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    el('state').textContent = vault.locked ? 'Vault locked' : vault.encrypted ? 'Encrypted · Unlocked' : 'Local library · Unencrypted';
    el('state').dataset.vault = vault.locked ? 'locked' : vault.encrypted ? 'open' : 'plain';
    el('lock').hidden = !vault.encrypted || vault.locked;
    el('oldPass').hidden = el('disableBox').hidden = !vault.encrypted;
    el('protect').elements.current.required = vault.encrypted;
    el('vaultTitle').textContent = vault.encrypted ? 'Change vault passphrase' : 'Protect this library';
    el('createVault').textContent = vault.encrypted ? 'Update passphrase' : 'Encrypt library';
    if (active === 'clips') await loadClips();
    if (active === 'privacy') showSettings();
    if (active === 'sync') await showSync();
  }

  // Clipboard access is deliberately explicit. Do not read the clipboard at
  // startup, on focus or in a content script. Support the native Paste event.
  async function imageSource(file) {
    if (!file || !['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('Choose a PNG, JPEG or WebP image.');
    if (file.size > 20 * 1024 * 1024) throw Error('Choose an image smaller than 20 MiB.');
    const image = await createImageBitmap(file);
    try {
      const ratio = Math.min(1, 2400 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      return png.length <= 1200000 ? png : canvas.toDataURL('image/webp', .85);
    } finally { image.close(); }
  }
  async function chooseImage(file) {
    const token = generation;
    const source = await imageSource(file);
    if (generation !== token || vault.locked) return;
    pendingImage = source;
    el('preview').src = source;
    el('clipText').hidden = true;
    el('preview').hidden = el('cancelClip').hidden = false;
  }
  function putText(text) {
    if (!text.trim()) throw Error('There is no text or screenshot to paste.');
    resetClip();
    el('clipText').value = text;
    el('clipText').focus();
  }
  click('paste', async () => {
    const token = generation;
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find(type => type.startsWith('image/'));
        if (imageType) {
          const file = await item.getType(imageType);
          if (token === generation) await chooseImage(file);
          return;
        }
        if (item.types.includes('text/plain')) {
          const text = await (await item.getType('text/plain')).text();
          if (token === generation) putText(text);
          return;
        }
      }
    } catch { /* Offer native paste if Chromium blocks the Clipboard API. */ }
    el('clipText').focus();
    notify('Paste directly into the new clip box with Ctrl+V or Command+V.', true);
  });
  listen(document, 'paste', async event => {
    if (vault.locked || route() !== 'clips' || event.target === el('clipSearch')) return;
    const file = Array.from(event.clipboardData.files).find(file => file.type.startsWith('image/'));
    if (file) { event.preventDefault(); await chooseImage(file); }
    else if (event.target !== el('clipText')) {
      event.preventDefault();
      putText(event.clipboardData.getData('text/plain'));
    }
  });
  click('browse', () => el('imageFile').click());
  listen(el('imageFile'), 'change', () => chooseImage(el('imageFile').files[0]));
  click('cancelClip', resetClip);
  click('saveClip', async () => {
    await command('clipAdd', {kind: pendingImage ? 'image' : 'text', value: pendingImage || el('clipText').value});
    resetClip();
    el('clipSearch').value = '';
    await loadClips();
    notify('Clip saved to this browser.');
  });
  click('clearClips', async () => {
    if (!confirm('Delete all saved clips, including screenshots?')) return;
    await command('clipsClear');
    await loadClips();
    notify('Clips cleared.');
  });
  function download(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  }
  function pngBlob(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext('2d').drawImage(image, 0, 0);
        canvas.toBlob(resolve, 'image/png');
      };
      image.onerror = () => reject(Error('Cannot load this image.'));
      image.src = source;
    });
  }
  function showItem(parent, item, source) {
    const { value, timestamp, kind } = item;
    if (typeof value !== 'string' || !value) return;
    const image = kind === 'image';
    if (image && !/^data:image\/(png|webp|jpeg);base64,/.test(value)) return;
    const card = add(parent,'article');
    add(card,'time', [source, human(timestamp)].filter(Boolean).join(' · '));
    if (image) {
      const img = add(card, 'img');
      img.alt = 'Saved screenshot';
      img.src = value;
    } else add(card, 'pre', value);
    const actions = add(card, 'div', '', 'row');
    button(actions, image ? 'Copy image' : 'Copy text', async () => {
      if (image) await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob(value) })]);
      else await navigator.clipboard.writeText(value);
      notify('Copied.');
    });
    if (image) button(actions, 'Download', () => download(value, 'clip-' + timestamp + '.' + value.split(/[;/]/)[1]));
    if (parent === el('clipList')) {
      button(actions,'Delete', async () => {
        if (!confirm('Delete this clip?')) return;
        await command('clipDelete', {id:item.id});
        await loadClips();
      }, 'right quiet danger');
    } else {
      button(actions, 'Save to clipboard library', async () => {
        await command('clipAdd', {kind, value});
        notify('Saved as a local clip.');
      });
    }
  }
  async function loadClips() {
    const token = generation;
    const list = await command('clips');
    if (generation !== token || vault.locked) return;
    clips = list;
    drawClips();
  }
  function drawClips() {
    const list = el('clipList');
    list.replaceChildren();
    const search = el('clipSearch').value.toLowerCase().trim();
    el('clipSearch').hidden = el('clearClips').hidden = !clips.length;
    el('clipCount').textContent = clips.length ? 'Saved clips · ' + clips.length + ' / 100' : 'Saved clips';
    for (const clip of clips) {
      if (!search || (clip.kind === 'text' && clip.value.toLowerCase().includes(search))) showItem(list, clip);
    }
    if (!list.children.length) add(list, 'p', clips.length ? 'No matching text.' : 'Your saved text and screenshots will appear here.', 'empty');
  }
  listen(el('clipSearch'), 'input', drawClips);
  const duration = days => days ? days + (days === 1 ? ' day' : ' days') : 'Never expire';
  for (const select of document.querySelectorAll('.period')) {
    for (const days of [0, 1, 3, 7, 14, 30, 90, 180, 365]) {
      add(select, 'option', duration(days)).value = String(days);
    }
  }
  function domain(text) {
    try {
      const url = new URL(text.includes('://') ? text : 'https://' + text);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error();
      const name = tgNormalizeHost(url.hostname);
      if (!name || name in Object.prototype || name.includes('..')) throw Error();
      return name;
    } catch { throw Error('Enter a domain, such as example.com.'); }
  }
  function showSettings() {
    const prefs = settings.getSettings();
    el('enabled').checked = prefs.captureEnabled;
    el('showStatus').checked = prefs.showStatus;
    el('allowedOnly').checked = prefs.allowedOnly;
    el('expiryDays').value = String(prefs.expiryDays);
    el('pauseState').textContent = prefs.pauseUntil ? 'Paused until ' + human(prefs.pauseUntil) :
      prefs.captureEnabled ? 'Saving on eligible sites' : 'Capture is off';
    el('pauseState').dataset.saving = String(prefs.captureEnabled && !prefs.pauseUntil);
    el('pause').textContent = prefs.pauseUntil ? 'Resume now' : 'Pause for 15 minutes';
    el('pause').disabled = !prefs.captureEnabled;
    el('protected').textContent = prefs.protectedSites.join(', ');
    el('sites').replaceChildren();
    for (const [list, label, remove] of [[prefs.allowedSites,'Allowed',settings.removeAllowedSite],
        [prefs.excludedSites,'Excluded',settings.removeExcludedSite]]) {
      for (const site of list) {
        const row = add(el('sites'),'div','','rule');
        add(row,'b',label);
        add(row,'span',site);
        button(row,'Remove', () => remove(site),'right quiet');
      }
    }
    el('rules').replaceChildren();
    for (const [site, days] of Object.entries(prefs.siteExpiry)) {
      const row = add(el('rules'),'div','','rule');
      add(row,'b',duration(days));
      add(row,'span',site);
      button(row,'Remove', () => {
        const rules = { ...settings.getSettings().siteExpiry };
        delete rules[site];
        return retention({siteExpiry:rules});
      },'right quiet');
    }
  }
  for (const [id, key] of [['enabled','captureEnabled'], ['allowedOnly','allowedOnly'], ['showStatus','showStatus']]) {
    listen(el(id),'change', async () => {
      try { await settings.updateSettings({[key]: el(id).checked}); }
      finally { showSettings(); }
    });
  }
  click('pause', () => settings.updateSettings({ pauseUntil: settings.getSettings().pauseUntil ? 0 : Date.now()+900000 }));
  form('siteForm', async args => {
    const host = domain(args.domain);
    const prefs = settings.getSettings();
    const allow = args.mode === 'allow';
    if (allow && prefs.protectedSites.some(d => tgDomainMatches(host,d))) throw Error('This site is always protected.');
    if (allow && prefs.excludedSites.some(d => d !== host && tgDomainMatches(host,d))) throw Error('Remove the parent domain exclusion first.');
    const allowedSites = prefs.allowedSites.filter(s => s !== host);
    const excludedSites = prefs.excludedSites.filter(s => s !== host);
    (allow ? allowedSites : excludedSites).push(host);
    await settings.updateSettings({allowedSites, excludedSites});
    el('siteForm').reset();
  });
  async function retention(rule) {
    try {
      const count = await command('previewExpiry', {rule});
      if (count && !confirm('This change permanently deletes ' + count + ' expired versions or clips now. Apply this rule?')) return;
      await settings.updateSettings(rule);
      const removed = await command('expire');
      notify(removed ? 'Rule saved. Expired items removed.' : 'Expiry rule saved.');
    } finally { showSettings(); }
  }
  form('defaultExpiry', () => retention({expiryDays: Number(el('expiryDays').value)}));
  form('siteExpiry', async args => {
    const host = domain(args.domain);
    await retention({ siteExpiry:{ ...settings.getSettings().siteExpiry, [host]: Number(args.days) } });
    el('siteExpiry').reset();
  });

  click('notice', () => notify(''));
  click('lock', async () => {
    await command('lock');
    await display();
    notify('Vault locked. Draft saving is paused.');
  });
  form('unlock',async ({passphrase}) => {
    await command('unlock',{passphrase});
    await display();
    notify('Vault unlocked.');
  });
  form('protect',async ({passphrase,current}) => {
    await command('protect',{ passphrase,current });
    await display();
    notify('Your local drafts and clips are encrypted.');
  });
  form('unprotect',async ({passphrase}) => {
    if (!confirm('Store existing and future drafts and clips without vault encryption?')) return;
    await command('unprotect',{passphrase});
    await display();
    notify('Local encryption removed.');
  });
  form('backup',async ({passphrase,pins}) => {
    if (passphrase.trim().length < 12) throw Error('Use at least 12 characters.');
    const token = generation;
    let data = await command('backup');
    if (pins) {
      const clips = Object.values(data.captures).flat().filter(v => v.pinned)
        .map(v => ({ kind:'text', value:v.text, timestamp:v.timestamp }));
      if (!clips.length) throw Error('Pin a draft in History before exporting pinned text.');
      data = { format:data.format, created:data.created, captures:{}, clips };
    }
    const salt = tgVault.salt();
    const key = await tgVault.derive(passphrase,salt);
    // The wire format remains compatible with backups created before the rename.
    const blob = { format:'typoguard-backup-v1', salt, ...await tgVault.seal(data,key) };
    if (token !== generation) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(blob)],{type:'application/json'}));
    download(url, 'koggguard-' + Date.now() + '.koggguard');
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    notify(pins ? 'Encrypted pinned text exported.' : 'Encrypted backup created. Keep its passphrase safe.');
  });
  form('readBackup',async ({backup,passphrase}) => {
    const token = generation;
    const view = el('backupItems');
    view.replaceChildren();
    if (!backup.size || backup.size > 12 * 1024 * 1024) throw Error('Choose a koggguard backup smaller than 12 MiB.');
    const blob = JSON.parse(await backup.text());
    if (blob.format !== 'typoguard-backup-v1') throw Error('Choose an encrypted koggguard backup.');
    const data = await tgVault.open(blob, await tgVault.derive(passphrase,blob.salt));
    if (data?.format !== 'typoguard-v1' || !data.captures || !Array.isArray(data.clips) ||
        !Object.values(data.captures).every(Array.isArray)) throw Error('Unrecognized backup.');
    if (token !== generation || !el('readBox').open) return;
    const drafts = Object.values(data.captures).flat().sort((a,b) => b.timestamp-a.timestamp);
    add(view,'p',drafts.length + ' draft versions and ' + data.clips.length + ' clips.');
    let index = 0;
    const items = drafts.map(v => ({kind:'text', value:v.text, timestamp:v.timestamp})).concat(data.clips);
    function more() {
      const end = Math.min(index + 30,items.length);
      while (index < end) showItem(view,items[index++],'Backup');
      if (index < items.length) button(view,'Show more',e => {e.currentTarget.remove();more();});
    }
    more();
    notify('Backup opened for reading.');
  });
  listen(el('readBox'),'toggle',() => { if (!el('readBox').open) el('backupItems').replaceChildren(); });

  async function showSync() {
    const token = generation;
    const [status, history] = await Promise.all([command('syncStatus'), storage.getHistory()]);
    if (token !== generation || vault.locked) return;
    el('syncStatus').textContent = !status.supported ? 'Sync unavailable' :
      status.ready ? 'Encrypted sync enabled' : status.enabled ? 'Reconnect to resume sync' : 'Sync is off';
    el('deviceId').textContent = 'Extension ID · ' + chrome.runtime.id;
    el('syncEnable').hidden = status.ready || !status.supported;
    el('publish').hidden = !status.ready;
    el('connect').textContent = status.enabled ? 'Reconnect' : 'Enable encrypted sync';
    const retry = !status.enabled && status.deviceId && status.lastError;
    el('disableSync').hidden = !status.enabled && !retry;
    el('disableSync').textContent = retry ? 'Retry removal' : 'Disconnect this device';
    const pinned = Object.values(history.captures).flat().filter(v => v.pinned)
      .map(v => ({ text:v.text, timestamp:v.timestamp, site:safeHost(v.pageUrl) }));
    const used = size(pinned);
    el('pinBudget').textContent = pinned.length + ' pinned · ' + (used/1024).toFixed(1) + ' of 22 KiB';
    const meter = add(el('pinBudget'),'meter');
    meter.max = 22*1024;
    meter.value = used;
    el('lastSync').textContent = status.lastError || (status.lastPublished ? 'Last submitted to browser sync ' + human(status.lastPublished) : '');
    const peers = el('peers');
    peers.replaceChildren();
    if (!status.ready) return;
    const others = await command('syncList');
    if (token !== generation || vault.locked) return;
    peers.replaceChildren();
    if (!others.length) add(peers,'p','No other devices have shared drafts yet.','empty');
    for (const peer of others) {
      for (const v of peer.pins) showItem(peers, {kind:'text', value:v.text, timestamp:v.timestamp}, v.site);
    }
  }
  function safeHost(url) {
    try { return new URL(url).hostname; } catch { return ''; }
  }
  form('syncEnable',async ({passphrase}) => {
    await command('syncEnable',{passphrase});
    await showSync();
    notify('Pinned drafts submitted to browser sync.');
  });
  click('publish',async () => {
    try { await command('syncPublish'); notify('Pinned drafts submitted to browser sync.'); }
    finally { await showSync(); }
  });
  click('disableSync',async () => {
    if (!confirm('Stop syncing and remove this device’s shared pins from browser sync? Local drafts stay here.')) return;
    try { await command('syncDisable'); notify('Device disconnected.'); }
    finally { await showSync(); }
  });

  listen(window,'hashchange', () => {
    window.scrollTo(0, 0);
    notify('');
    el('readBox').open = false;
    el('backupItems').replaceChildren();
    for (const input of document.querySelectorAll('[type="password"]')) input.value = '';
    return display();
  });
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area === 'local' && changes.tg_surface) applySurface(changes.tg_surface.newValue);
    if (area === 'local' && (changes.tg_locked || (changes.tg_vault && !changes.tg_vault.oldValue !== !changes.tg_vault.newValue))) {
      if (changes.tg_locked?.newValue) { generation++; vault.locked = true; forget(); }
      display().catch(handle);
      return;
    }
    if (vault.locked) return;
    if (area === 'local' && changes.tg_revision && route() === 'clips') loadClips().catch(handle);
    if (route() === 'sync' && (area === 'sync' || changes.tg_sync_options || changes.tg_revision)) showSync().catch(handle);
  });
  settings.onChange(() => { if (!vault.locked) showSettings(); });
  settings.ready().then(display).catch(handle);
})();
