// koggguard recovery popup. Keep original text inside the extension until the user chooses an action.
(function initPopup() {
  const settings = window.typoGuardSettings;
  const storage = window.typoGuardStorage;
  const byId = (id) => document.getElementById(id);
  const editorList = byId('editor-list');
  const historyList = byId('history-list');
  const historyItems = byId('history-items');
  const stats = byId('stats');
  const emptyState = byId('empty-state');
  const status = byId('popup-status');
  const btnExport = byId('btn-export');
  const btnClearAll = byId('btn-clear-all');
  const settingsPanel = byId('settings-panel');
  const captureEnabled = byId('setting-capture-enabled');
  const exclusionInput = byId('exclusion-input');
  const exclusionList = byId('exclusion-list');
  const addExclusion = byId('btn-add-exclusion');
  const protectedSites = byId('protected-sites');
  const historyActions = document.querySelector('.history-actions');
  const tabs = document.querySelectorAll('.tab-btn');
  const search = byId('draft-search');
  const site = byId('site-filter');
  const date = byId('date-filter');
  const pinned = byId('pinned-only');
  const panel = byId('comparison');
  const savedPanel = byId('saved-paragraphs');
  const currentPanel = byId('current-paragraphs');
  const undoButton = byId('btn-undo');
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  let currentTab = 'editors';
  let captures = {};
  let metadata = {};
  let locked = false;
  let encrypted = false;
  let revision = 0;
  let activeComparison, undo, undoExpiry;
  let operation = 0;

  const reduceGlass = matchMedia('(prefers-reduced-transparency: reduce)');
  let surface;
  function applySurface(value) {
    surface = value;
    document.documentElement.dataset.surface = ['glass', 'solid'].includes(value)
      ? value : reduceGlass.matches ? 'solid' : 'glass';
  }
  reduceGlass.addEventListener('change', () => applySurface(surface));
  chrome.storage.local.get('tg_surface').then(data => applySurface(data.tg_surface)).catch(() => applySurface());
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.tg_surface) applySurface(changes.tg_surface.newValue);
  });

  function notify(message, error = false) {
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('error', error);
  }

  // All draft, URL and site data enters the document as text, never markup.
  function add(parent, tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  }

  function addIcon(node, path) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const shape = document.createElementNS(ns, 'path');
    shape.setAttribute('d', path);
    svg.append(shape);
    node.prepend(svg);
  }

  function editorsWithData() {
    return Object.keys(captures).filter(id => captures[id]?.length);
  }

  function clearPrivateState() {
    ++operation;
    closeComparison();
    clearUndo();
    notify('');
  }

  async function loadData() {
    const request = ++revision;
    const result = await storage.getHistory();
    if (revision !== request) return;
    locked = !!result.locked;
    encrypted = !!result.encrypted;
    captures = locked ? {} : result.captures;
    metadata = locked ? {} : result.metadata;
    if (locked) {
      clearPrivateState();
      resetFilters();
    } else if (activeComparison) {
      const { id, version } = activeComparison;
      if (!captures[id]?.some(v => v.timestamp === version.timestamp && v.text === version.text)) {
        clearPrivateState();
      }
    }
    if (site) {
      const selected = site.value;
      const sites = new Set();
      for (const versions of Object.values(captures)) {
        for (const version of versions) {
          const domain = address(version)?.host;
          if (domain) sites.add(domain);
        }
      }
      site.replaceChildren(new Option('All sites', ''));
      for (const host of [...sites].sort()) site.add(new Option(host, host));
      if (sites.has(selected)) site.value = selected;
    }
    render();
  }

  function loadError() {
    ++revision;
    captures = metadata = {};
    clearPrivateState();
    resetFilters();
    site?.replaceChildren(new Option('All sites', ''));
    render();
    notify('Could not load drafts. Reopen koggguard to try again.', true);
  }

  function address(version) {
    try { return new URL(version.pageUrl); } catch { return null; }
  }

  function pageLabel(version) {
    const url = address(version);
    return url ? url.host + (url.pathname === '/' ? '' : url.pathname) : 'Unknown page';
  }

  function render() {
    const ids = editorsWithData();
    const count = ids.reduce((total, id) => total + captures[id].length, 0);
    stats.textContent = locked ? 'Vault locked' :
      `${ids.length} editor${ids.length === 1 ? '' : 's'} · ${count} capture${count === 1 ? '' : 's'}`;
    const show = count && !locked && currentTab !== 'settings';
    const empty = !count && !locked && currentTab !== 'settings';
    byId('locked-state')?.classList.toggle('hidden', !locked || currentTab === 'settings');
    emptyState.classList.toggle('hidden', !empty);
    emptyState.style.display = empty ? 'block' : 'none';
    const hint = emptyState.querySelector('p');
    if (hint) {
      const prefs = settings.getSettings();
      hint.textContent = !prefs.captureEnabled || prefs.pauseUntil > Date.now()
        ? 'Text capture is paused. Resume saving in Settings or the library.'
        : 'Type in a supported text box on an allowed site. koggguard saves drafts in this browser.';
    }
    for (const btn of tabs) {
      const active = btn.dataset.tab === currentTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    historyActions.classList.toggle('hidden', !show);
    btnExport.classList.toggle('hidden', !show);
    btnExport.textContent = encrypted ? 'Encrypted export ↗' : 'Export History';
    editorList.classList.toggle('hidden', !show || currentTab !== 'editors');
    historyList.classList.toggle('hidden', !show || currentTab !== 'history');
    settingsPanel.classList.toggle('hidden', currentTab !== 'settings');
    editorList.replaceChildren();
    historyItems.replaceChildren();
    if (currentTab === 'settings') return renderSettings();
    if (show) renderList(ids);
  }

  function localDate(timestamp) {
    const d = new Date(timestamp);
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }

  function resetFilters() {
    if (!search) return;
    search.value = site.value = date.value = '';
    pinned.checked = false;
  }

  // Build sessions before filtering. A search must not turn a typing burst
  // into several unrelated sessions just because some snapshots don't match.
  function historySessions(ids, term) {
    const groups = [];
    const targetDay = date?.value;
    for (const id of ids) {
      let group;
      for (const [index, version] of captures[id].entries()) {
        const key = version.pageKey || version.pageUrl;
        const dateKey = localDate(version.timestamp);
        if (!group || group.key !== key || group.dateKey !== dateKey ||
            version.timestamp - group.end > 30 * 60 * 1000) {
          group = { key, dateKey, start: version.timestamp, entries: [] };
          groups.push(group);
        }
        group.end = version.timestamp;
        if (pinned?.checked && !version.pinned) continue;
        if (targetDay && dateKey !== targetDay) continue;
        if (site?.value && address(version)?.host !== site.value) continue;
        if (term && !version.text.toLowerCase().includes(term) && !pageLabel(version).toLowerCase().includes(term)) continue;
        group.entries.push({ id, version, index, group });
      }
    }
    return groups.filter(g => g.entries.length).sort((a, b) => b.end - a.end);
  }

  function renderList(ids) {
    const history = currentTab === 'history';
    const term = history ? search?.value.trim().toLowerCase() || '' : '';
    const list = history ? historyItems : editorList;
    const entries = history
      ? historySessions(ids, term).flatMap(group => group.entries.reverse())
      : ids.map(id => ({ id, version: captures[id].at(-1), index: captures[id].length - 1 }))
        .sort((a, b) => b.version.timestamp - a.version.timestamp);
    if (history && search) {
      byId('results-count').textContent = `${entries.length} matching version${entries.length === 1 ? '' : 's'}`;
      byId('clear-filters').disabled = !(term || site.value || date.value || pinned.checked);
      if (!entries.length) add(list, 'p', 'empty-state', 'No matches. Try another phrase or reset the filters.');
    }

    // Render long histories incrementally while searching across all versions.
    let next = 0;
    const more = document.createElement('button');
    more.className = 'btn-copy';
    function showMore() {
      more.remove();
      const end = Math.min(next + 40, entries.length);
      while (next < end) {
        const entry = entries[next++];
        const group = entry.group;
        if (group && entry === group.entries[0]) {
          const start = time.format(group.start);
          const finish = time.format(group.end);
          const when = start === finish ? start : `${start} – ${finish}`;
          const n = group.entries.length;
          add(list, 'h3', 'session-title', `${day.format(group.start)} · ${when} · ${n} version${n === 1 ? '' : 's'}`);
        }
        renderVersion(list, entry, history, term);
      }
      if (next < entries.length) {
        more.textContent = `Show more (${entries.length - next} remaining)`;
        list.append(more);
      }
    }
    more.addEventListener('click', showMore);
    showMore();
  }

  function excerpt(node, text, term) {
    const index = term ? text.toLowerCase().indexOf(term) : -1;
    const start = Math.max(index - 48, 0);
    const end = Math.max(start + 180, index + term.length);
    if (start) node.append('…');
    if (index >= 0) {
      node.append(text.slice(start, index));
      add(node, 'mark', '', text.slice(index, index + term.length));
      node.append(text.slice(index + term.length, end));
    } else node.append(text.slice(0, end));
    if (text.length > end) node.append('…');
  }

  function renderVersion(list, { id, version, index }, history, term) {
    const row = add(list, 'article', history ? 'history-item' : 'editor-item');
    row.dataset.editorId = id;
    const header = add(row, 'div', 'editor-header');
    const label = pageLabel(version);
    const title = add(header, 'span', 'editor-url', label);
    title.title = label;
    const pin = add(header, 'button', 'btn-pin', version.pinned ? 'Pinned' : 'Pin');
    addIcon(pin, 'm12 2 3 6.5 7 .9-5 5 1.15 7-6.15-3.3-6.15 3.3 1.15-7-5-5 7-.9Z');
    pin.setAttribute('aria-pressed', String(!!version.pinned));
    pin.title = 'Pinned versions stay in History until you remove them.';
    pin.addEventListener('click', async () => {
      pin.disabled = true;
      try {
        const isPinned = await storage.togglePin(id, version);
        await loadData();
        if (!locked) notify(isPinned ? 'Version pinned.' : 'Version unpinned. Expiry rules apply again.');
      } catch {
        notify('Unable to update this pin. Check the vault and storage settings.', true);
      } finally { pin.disabled = false; }
    });
    if (!history) {
      const remove = add(header, 'button', 'btn-delete', 'Delete');
      remove.setAttribute('aria-label', `Delete saved versions for ${label}`);
      remove.addEventListener('click', () => clearDrafts(id));
    }
    const details = add(row, 'div', 'capture-header');
    add(details, 'span', '', new Date(version.timestamp).toLocaleString());
    const count = captures[id].length;
    const suffix = !history && count > 1 ? ` · ${count} versions` : '';
    add(details, 'span', '', `${version.text.length} chars${suffix}`);

    const preview = add(row, 'details', '');
    const summary = add(preview, 'summary', '', 'Full text');
    excerpt(add(summary, 'span', 'capture-text preview'), version.text, term);
    preview.addEventListener('toggle', () => {
      if (preview.open && !preview.querySelector('div')) add(preview, 'div', 'capture-text', version.text);
    });

    const actions = add(row, 'div', 'version-actions');
    const restore = add(actions, 'button', 'btn-restore', history ? 'Restore this version' : 'Restore latest');
    const compare = add(actions, 'button', 'btn-compare', 'Compare');
    if (version.copyOnly || !id.startsWith('tg-perm-v2-')) {
      restore.textContent = 'Copy only';
      restore.title = compare.title = 'The original field could not be identified reliably.';
      restore.disabled = compare.disabled = true;
    }
    restore.dataset.restoreId = id;
    restore.dataset.captureIndex = index;
    restore.addEventListener('click', () => act({ id, version }, 'restore'));
    compare.addEventListener('click', () => act({ id, version }, 'compare'));
    const copy = add(actions, 'button', 'btn-copy', 'Copy text');
    addIcon(restore, 'M3 5v6h6m-6-1a9 9 0 1 1 2 8');
    addIcon(compare, 'M4 4h16v16H4ZM12 4v16');
    addIcon(copy, 'M9 9h11v12H9ZM15 6V3H4v12h2');
    copy.addEventListener('click', () => copyText(version.text, preview));
  }

  async function copyText(text, preview) {
    try {
      await navigator.clipboard.writeText(text);
      notify('Text copied.');
    } catch {
      if (preview) preview.open = true;
      notify('Clipboard unavailable. Select the text to copy it manually.', true);
    }
  }

  function clearUndo() {
    undo = null;
    clearTimeout(undoExpiry);
    undoButton?.classList.add('hidden');
  }

  function send(tabId, request) {
    return new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(tabId, request, response => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(response);
      });
    });
  }

  async function act(target, action, extras = {}) {
    const { id, version, tabId } = target;
    const step = ++operation;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id == null || (tabId != null && tab.id !== tabId) ||
          !await storage.matchesPage(version, tab.url)) {
        notify('Open the original page to restore this version, or use Copy text.', true);
        return;
      }
      if (step !== operation || locked) return;
      if (!settings.isEnabledForSite(new URL(tab.url).hostname)) {
        notify('koggguard is paused or excluded here. You can still copy text.', true);
        return;
      }
      const request = {
        action: 'typoguard-' + action, editorId: id, pageUrl: tab.url, editorType: version.editorType, ...extras,
      };
      if (action === 'restore') Object.assign(request, { text: version.text, allowOverwrite: false });
      let result = await send(tab.id, request);
      if (step !== operation) return;
      if (action === 'restore' && result?.needsConfirmation) {
        if (!confirm('Replace the text currently in this editor with the saved version?')) {
          notify('The current text was left unchanged.');
          return;
        }
        result = await send(tab.id, { ...request, allowOverwrite: true });
        if (step !== operation) return;
      }
      if (!result?.success) {
        if (action === 'undo') clearUndo();
        notify(result?.error || 'Unable to reach this field. Try Copy text.', true);
        return;
      }
      if (action === 'compare') {
        return showComparison({ id, version, tabId: tab.id }, result);
      }
      closeComparison();
      clearUndo();
      if (result.undoId) {
        undo = { id, version, tabId: tab.id, undoId: result.undoId };
        undoButton?.classList.remove('hidden');
        undoExpiry = setTimeout(clearUndo, 120000);
      }
      notify(action === 'undo' ? 'Change undone.' : action === 'insert' ? 'Passage inserted.' : 'Saved text restored.');
    } catch {
      notify('Could not reach this page. Reload it or copy the saved text.', true);
    }
  }

  // Match paragraphs by content and occurrence count. Moved paragraphs are
  // still present, while deleting one copy of a repeated line remains visible.
  function paragraphs(text) {
    return text.split(/\r\n?|\n/).filter(line => line.trim());
  }
  function differences(lines, other) {
    const counts = new Map();
    for (const line of other) counts.set(line.trim(), (counts.get(line.trim()) || 0) + 1);
    return lines.map(line => {
      const n = counts.get(line.trim()) || 0;
      if (n) counts.set(line.trim(), n - 1);
      return !n;
    });
  }

  function closeComparison() {
    activeComparison = null;
    savedPanel?.replaceChildren();
    currentPanel?.replaceChildren();
    panel?.classList.add('hidden');
    document.body.classList.remove('comparing');
  }

  function showComparison(target, result) {
    const saved = paragraphs(target.version.text);
    const current = paragraphs(result.currentText);
    const missing = differences(saved, current);
    const added = differences(current, saved);
    const count = missing.filter(Boolean).length;
    const first = missing.indexOf(true);
    activeComparison = { ...target, comparisonId: result.comparisonId, canInsert: result.canInsert,
      saved, separator: /\n\s*\n/.test(target.version.text) ? '\n\n' : '\n' };
    notify('');
    clearUndo();
    document.body.classList.add('comparing');
    panel.classList.remove('hidden');
    byId('saved-time').textContent = new Date(target.version.timestamp).toLocaleString();
    byId('comparison-description').textContent = count
      ? `${count} saved passage${count === 1 ? '' : 's'} missing or changed. Choose the text highlighted in yellow.`
      : 'All saved passages appear in the current text. Select any passage to reuse it.';
    byId('insertion-note').textContent = !result.canInsert
      ? 'Place your cursor in the original field and compare again, or copy your selection.'
      : result.hasSelection ? 'Insertion keeps the selection and adds text after it.' : 'Insertion keeps the rest of your current text.';
    savedPanel.replaceChildren();
    currentPanel.replaceChildren();
    saved.forEach((line, i) => {
      const label = add(savedPanel, 'label', missing[i] ? 'passage missing' : 'passage');
      const box = add(label, 'input', '');
      box.type = 'checkbox';
      box.value = i;
      box.checked = i === first;
      add(label, 'span', '', line);
    });
    current.forEach((line, i) => add(currentPanel, 'p', added[i] ? 'passage new' : 'passage', line));
    if (!current.length) add(currentPanel, 'p', '', 'The current field is empty.');
    byId('select-missing').disabled = count === 0;
    updateSelection();
    savedPanel.querySelector('.missing')?.scrollIntoView({ block: 'nearest' });
    byId('back-to-list').focus();
  }

  function selectedText() {
    const { saved, separator } = activeComparison;
    return [...savedPanel.querySelectorAll('input:checked')].map(box => saved[box.value]).join(separator);
  }

  function updateSelection() {
    const count = savedPanel.querySelectorAll('input:checked').length;
    byId('selection-count').textContent = `${count} selected`;
    byId('insert-selected').disabled = !count || !activeComparison.canInsert;
    byId('copy-selected').disabled = !count;
  }

  savedPanel?.addEventListener('change', updateSelection);
  byId('select-missing')?.addEventListener('click', () => {
    for (const box of savedPanel.querySelectorAll('input')) box.checked = !!box.closest('.missing');
    updateSelection();
  });
  byId('back-to-list')?.addEventListener('click', () => { ++operation; closeComparison(); notify(''); });
  byId('restore-all')?.addEventListener('click', () => act(activeComparison, 'restore'));
  byId('copy-selected')?.addEventListener('click', () => copyText(selectedText()));
  byId('insert-selected')?.addEventListener('click', () => act(activeComparison, 'insert', {
    comparisonId: activeComparison.comparisonId,
    text: selectedText(),
    breaks: byId('keep-breaks').checked ? activeComparison.separator.length : 0,
  }));
  undoButton?.addEventListener('click', () => { if (undo) act(undo, 'undo', { undoId: undo.undoId }); });

  function filter() {
    historyItems.scrollTop = 0;
    render();
  }
  search?.addEventListener('input', filter);
  for (const control of [date, site, pinned]) control?.addEventListener('change', filter);
  byId('clear-filters')?.addEventListener('click', () => { resetFilters(); filter(); });

  function renderSettings() {
    const values = settings.getSettings();
    captureEnabled.checked = !!values.captureEnabled;
    const policy = byId('capture-policy');
    if (policy) policy.textContent = values.pauseUntil > Date.now()
      ? 'Paused until ' + new Date(values.pauseUntil).toLocaleString() + '. Resume from the library.'
      : values.allowedOnly ? 'Capture is limited to sites on your allowed list.' : '';
    exclusionList.replaceChildren();
    if (!values.excludedSites.length) add(exclusionList, 'div', 'exclusion-item', 'No excluded sites');
    for (const site of values.excludedSites) {
      const item = add(exclusionList, 'div', 'exclusion-item');
      add(item, 'span', '', site);
      const remove = add(item, 'button', 'exclusion-remove', 'Remove');
      remove.dataset.removeSite = site;
      remove.setAttribute('aria-label', `Remove exclusion for ${site}`);
      remove.addEventListener('click', () => saveSetting(
        () => settings.removeExcludedSite(site), `Removed the exclusion for ${site}.`
      ));
    }
    protectedSites.textContent = values.protectedSites.join(', ');
  }

  async function saveSetting(write, message) {
    settingsPanel.inert = true;
    try {
      await write();
      notify(message);
      return true;
    } catch {
      notify('Could not save this setting. Please try again.', true);
      return false;
    } finally {
      renderSettings();
      settingsPanel.inert = false;
    }
  }

  function parseHost(input) {
    try {
      const url = new URL(input.includes('://') ? input : `https://${input}`);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
      const host = url.hostname.replace(/^www\./, '').replace(/\.$/, '');
      if (/^[a-z0-9.-]+$/.test(host) && !host.split('.').includes('')) return host;
      if (host.startsWith('[') && host.endsWith(']')) return host; // IPv6
    } catch {
      // The caller shows validation feedback and keeps the input editable.
    }
    return '';
  }

  addExclusion.addEventListener('click', async () => {
    const site = parseHost(exclusionInput.value.trim());
    if (!site) {
      notify('Enter a domain like example.com or paste a web address.', true);
      exclusionInput.focus();
      return;
    }
    const { excludedSites, protectedSites } = settings.getSettings();
    if ([...excludedSites, ...protectedSites].some((s) => site === s || site.endsWith(`.${s}`))) {
      notify(`${site} is already excluded.`);
      return;
    }
    if (await saveSetting(() => settings.addExcludedSite(site), `Excluded ${site} and its subdomains.`)) {
      exclusionInput.value = '';
      exclusionInput.focus();
    }
  });

  exclusionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) addExclusion.click();
  });

  captureEnabled.addEventListener('change', () => {
    const enabled = captureEnabled.checked;
    saveSetting(() => settings.updateSettings({ captureEnabled: enabled }),
      enabled ? 'Capture enabled on allowed sites.' : 'Capture paused.');
  });

  async function clearDrafts(id) {
    let prompt = 'Delete all saved drafts? Your settings and site exclusions will stay in place.';
    if (id !== undefined) {
      // A legacy editor ID can group histories from several different pages.
      const pages = new Set(captures[id].map((version) => version.pageUrl));
      prompt = pages.size > 1
        ? `This older draft contains versions from ${pages.size} pages. Delete all of those versions?`
        : 'Delete the draft and all saved versions for this editor?';
    }
    const versions = id === undefined ? Object.values(captures).flat() : captures[id];
    if (versions.some(v => v.pinned)) prompt += ' This also removes pinned versions.';
    if (!confirm(prompt)) return;
    try {
      // Delete against fresh storage, never write a stale popup snapshot back.
      if (id === undefined) await storage.clearAllData();
      else await storage.clearEditorData(id);
      await loadData();
      notify(id === undefined ? 'All saved drafts deleted.' : 'Saved versions deleted.');
    } catch {
      notify('Could not verify deletion. Reopen koggguard to check.', true);
    }
  }

  function exportHistory() {
    const payload = {
      exportedAt: new Date().toISOString(),
      editors: editorsWithData().map((id) => ({
        editorId: id,
        metadata: metadata[id] || {},
        captures: captures[id],
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `koggguard-history-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  btnClearAll.addEventListener('click', () => clearDrafts());
  btnExport.addEventListener('click', () => {
    if (locked) return;
    if (encrypted) window.open('library.html#vault', '_blank', 'noopener');
    else if (confirm('Export readable draft text and page addresses to a JSON file?')) exportHistory();
  });
  for (const btn of tabs) {
    btn.disabled = true;
    btn.addEventListener('click', () => {
      notify('');
      currentTab = btn.dataset.tab;
      render();
    });
  }

  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.tg_cleared || changes.tg_settings || changes.tg_locked) clearPrivateState();
    if (changes.tg_locked?.newValue === true) {
      locked = true;
      captures = metadata = {};
      resetFilters();
      site?.replaceChildren(new Option('All sites', ''));
      render();
    }
    if (changes.tg_revision || changes.tg_captures || changes.tg_locked || changes.tg_settings) {
      loadData().catch(loadError);
    }
  });

  settings.ready().then(loadData).then(() => {
    for (const btn of tabs) btn.disabled = false;
  }).catch(loadError);
})();
