/**
 * koggguard — editor discovery. Keep editor identity in the isolated-world
 * registry. The DOM marker is a diagnostic hint, never authority to restore.
 */

const SUPPORTED_EDITOR_SELECTOR = 'textarea, [contenteditable]';
const editorRegistry = new Map(); // Element -> live record
const editorsById = new Map();    // ID -> live record
const permanentEditorIds = new WeakMap();
let nextEditorId = 1;
let observedPageUrl = location.href;
let editorObserver = null;
const referencedLabelIds = new Set();

const editorEventListeners = {
  registered: new Set(),
  deregistered: new Set()
};

function onEditorsChanged(eventType, callback) {
  if (!['registered', 'deregistered'].includes(eventType)) {
    throw new Error('eventType must be "registered" or "deregistered"');
  }
  editorEventListeners[eventType].add(callback);
  return () => editorEventListeners[eventType].delete(callback);
}

function notifyEditorListeners(eventType, record) {
  for (const callback of editorEventListeners[eventType]) {
    try {
      callback(record);
    } catch (error) {
      console.error('koggguard: editor listener failed', eventType);
    }
  }
}

function getEditorType(element) {
  if (element instanceof HTMLTextAreaElement) return 'textarea';
  // Nested editable spans are part of the same editing host. Their input
  // events bubble to it and must not yield duplicate drafts.
  if (element instanceof HTMLElement &&
      element.matches('[contenteditable]:not(input, select, button)') &&
      element.isContentEditable && !element.parentElement?.isContentEditable) {
    return 'contenteditable';
  }
  return null;
}

function isEditorUsable(element) {
  if (!document.contains(element) || element.matches(':disabled, [readonly]') ||
      element.closest('[hidden], [inert], [aria-hidden="true" i], [aria-disabled="true" i], [aria-readonly="true" i]')) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) return false;

  for (let node = element; node; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' ||
        style.visibility === 'collapse' || style.contentVisibility === 'hidden' ||
        style.opacity === '0') return false;
  }
  return true;
}

// Reuse this gate immediately before reading or restoring an editor. A page
// can change its attributes before the MutationObserver runs.
function isEditorAllowed(element) {
  return !!getEditorType(element) &&
    (!window.typoGuardSettings || window.typoGuardSettings.isEnabledForSite()) &&
    isEditorUsable(element) &&
    !window.typoGuardSafety?.isSensitiveField(element);
}

function discoverEditors() {
  return Array.from(document.querySelectorAll(SUPPORTED_EDITOR_SELECTOR));
}

// Use the entire URL and field identity, including Unicode. The old truncated
// base64 prefix could be identical for every textarea on unrelated sites.
// This compact, non-secret identifier is an index, not a permission check.
function editorFingerprint(element) {
  const form = element.form instanceof HTMLFormElement ? element.form : element.closest('form');
  const name = element.getAttribute('name');
  const scope = !element.id && element.parentElement?.closest('[id]');
  const key = JSON.stringify([
    location.href, element.tagName, element.id, name,
    form?.getAttribute('id'), form?.getAttribute('name'), form?.getAttribute('action'),
    scope?.id, !element.id && !name ? element.getAttribute('aria-label') : null
  ]);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995);
  }
  return 'tg-perm-v2-' + (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

// Preserve duplicate fields' slots across reordering, hiding and rediscovery.
// Replacements can reclaim a detached node's slot immediately. Hidden siblings
// also reserve slots so toggling panels cannot merge two unrelated histories.
function assignEditorIds(elements) {
  const used = new Set();
  const pending = new Map();
  const occurrences = new Map();
  for (const element of elements) {
    const base = editorFingerprint(element);
    occurrences.set(base, (occurrences.get(base) || 0) + 1);
    const prior = permanentEditorIds.get(element);
    const live = prior && editorsById.get(prior.id);
    if (prior?.base === base && !used.has(prior.id) && (!live || live.element === element)) {
      used.add(prior.id);
    } else {
      pending.set(element, base);
    }
  }

  const counts = new Map();
  for (const [element, base] of pending) {
    let index = counts.get(base) || 0;
    let id;
    do {
      id = index ? base + '-' + index : base;
      index++;
    } while (used.has(id));
    counts.set(base, index);
    permanentEditorIds.set(element, { base, id });
    used.add(id);
  }
  // Identical fields can swap order on reload. Let the user copy those
  // versions rather than guessing which field should receive the text.
  for (const element of elements) {
    const slot = permanentEditorIds.get(element);
    slot.ambiguous = occurrences.get(slot.base) > 1;
  }
}

function registerEditor(element) {
  if (editorRegistry.has(element) || !isEditorAllowed(element)) return null;
  // Direct callers may register an editor before the first document scan.
  if (!permanentEditorIds.has(element)) assignEditorIds(discoverEditors());
  const { id } = permanentEditorIds.get(element);
  const record = {
    id, element, type: getEditorType(element),
    get ambiguous() { return permanentEditorIds.get(element)?.ambiguous; },
    pageUrl: location.href, registeredAt: Date.now()
  };
  editorRegistry.set(element, record);
  editorsById.set(id, record);
  element.setAttribute('data-tg-id', id);
  nextEditorId++;
  notifyEditorListeners('registered', record);
  return record;
}

function deregisterEditor(record) {
  editorRegistry.delete(record.element);
  editorsById.delete(record.id);
  if (record.element.getAttribute('data-tg-id') === record.id) {
    record.element.removeAttribute('data-tg-id');
  }
  notifyEditorListeners('deregistered', record);
}

function deregisterRemovedEditors() {
  const removed = [];
  for (const record of editorRegistry.values()) {
    if (!document.contains(record.element)) {
      deregisterEditor(record);
      removed.push(record);
    }
  }
  return removed;
}

function refreshEditors() {
  observedPageUrl = location.href;
  const enabled = !window.typoGuardSettings || window.typoGuardSettings.isEnabledForSite();
  const candidates = enabled ? discoverEditors() : [];
  // Keep watching labels on blocked candidates so a later change back to
  // an ordinary editor can safely re-enable it.
  referencedLabelIds.clear();
  for (const element of candidates) {
    const references = element.getAttribute('aria-labelledby');
    if (references) for (const id of references.split(/\s+/)) if (id) referencedLabelIds.add(id);
  }
  assignEditorIds(candidates);

  // Tear down listeners before attaching a new node with the same logical ID.
  for (const [element, record] of editorRegistry) {
    if (!enabled || record.pageUrl !== observedPageUrl ||
        record.id !== permanentEditorIds.get(element)?.id || !isEditorAllowed(element)) {
      deregisterEditor(record);
    }
  }
  const added = [];
  for (const element of candidates) {
    const record = registerEditor(element);
    if (record) added.push(record);
  }
  return added;
}

function registerAllEditors() {
  return refreshEditors();
}

function getEditorRecord(element) {
  return editorRegistry.get(element);
}

function containsEditor(node) {
  return node instanceof Element &&
    (node.matches(SUPPORTED_EDITOR_SELECTOR) || !!node.querySelector(SUPPORTED_EDITOR_SELECTOR));
}

function affectsLabel(node) {
  for (let el = node; el; el = el.parentElement) {
    if (el.matches(SUPPORTED_EDITOR_SELECTOR)) return false;
    if (el.matches('label') || referencedLabelIds.has(el.id)) return true;
  }
  return false;
}

// Avoid rescanning on normal typing, unrelated style updates or banner markup.
function affectsDiscovery(mutation) {
  const target = mutation.target;
  if (mutation.type === 'characterData') return affectsLabel(target.parentElement);
  if (mutation.type === 'attributes') {
    if (mutation.attributeName === 'id' &&
        (referencedLabelIds.has(target.id) || referencedLabelIds.has(mutation.oldValue))) return true;
    if (['role', 'autocomplete', 'aria-label', 'aria-labelledby', 'data-typoguard-ignore', 'data-koggguard-ignore']
        .includes(mutation.attributeName) && target.closest('[contenteditable]')) return true;
    return editorRegistry.has(target) || containsEditor(target) ||
      target.matches('form, label, input[type="password" i], input[autocomplete]') ||
      (target.matches('input') && ['type', 'autocomplete'].includes(mutation.attributeName));
  }
  const safetyHints = 'label, input[type="password" i], input[autocomplete], [data-typoguard-ignore], [data-koggguard-ignore]';
  for (const nodes of [mutation.addedNodes, mutation.removedNodes]) {
    for (const node of nodes) {
      if (!(node instanceof Element)) continue;
      if (containsEditor(node) || node.matches(safetyHints) || node.querySelector(safetyHints)) return true;
      if (referencedLabelIds.size && (referencedLabelIds.has(node.id) ||
          Array.from(node.querySelectorAll('[id]')).some(el => referencedLabelIds.has(el.id)))) return true;
    }
  }
  return target instanceof Element && affectsLabel(target);
}

function handleMutations(mutations) {
  if (!editorRegistry.size && window.typoGuardSettings && !window.typoGuardSettings.isEnabledForSite()) {
    return;
  }
  if (observedPageUrl !== location.href || mutations.some(affectsDiscovery)) {
    refreshEditors();
  }
}

function startEditorObserver() {
  if (editorObserver) return;
  editorObserver = new MutationObserver(handleMutations);
  editorObserver.observe(document, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: [
      'id', 'name', 'form', 'action', 'for', 'type', 'role', 'autocomplete', 'placeholder',
      'aria-label', 'aria-labelledby', 'aria-placeholder', 'title', 'data-placeholder',
      'contenteditable', 'data-typoguard-ignore', 'data-koggguard-ignore', 'disabled', 'readonly', 'hidden', 'inert', 'open',
      'style', 'class', 'aria-disabled', 'aria-readonly', 'aria-hidden'
    ]
  });
  const onRouteChange = () => {
    if (observedPageUrl !== location.href) refreshEditors();
  };
  window.navigation?.addEventListener('currententrychange', onRouteChange);
  window.addEventListener('popstate', onRouteChange);
  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('pageshow', refreshEditors);

  // CSS-only changes, e.g. a transition revealing an editor after a tab
  // switch, need not produce DOM mutations. Recheck on focus before typing.
  document.addEventListener('focusin', (event) => {
    if (observedPageUrl !== location.href || event.target.matches?.(SUPPORTED_EDITOR_SELECTOR)) {
      refreshEditors();
    }
  }, true);
}

function typoGuardDebug() {
  return {
    registrySize: editorRegistry.size,
    nextId: nextEditorId,
    editors: Array.from(editorRegistry.values(), (record) => ({
      id: record.id,
      type: record.type,
      connected: document.contains(record.element),
      tagName: record.element.tagName.toLowerCase(),
      domId: record.element.id || null
    }))
  };
}

window.typoGuardEditorEvents = { onEditorsChanged };
window.typoGuardDiscovery = {
  registerAllEditors,
  refreshEditors,
  startEditorObserver,
  isEditorAllowed,
  getEditorById: (id) => editorsById.get(id),
  getEditorRegistrySize: () => editorRegistry.size,
  getEditorRegistry: () => editorRegistry
};
