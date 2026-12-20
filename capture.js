// Only keep text after an edit. Initial page content and untouched fields
// must never enter history just because the user changed tabs.
const CAPTURE_CONFIG = {
  maxCapturesPerEditor: 50,
  maxBufferChars: 500000,
  debounceMs: 1000,
  maxWaitMs: 5000,
};
const captureBuffer = new Map();
const captureSequence = new Map();
const pendingEdits = new Map();
const editorListeners = new Map();
const pendingWrites = new Map();

function discardEdit(id) {
  const pending = pendingEdits.get(id);
  if (!pending) return;
  clearTimeout(pending.idle);
  clearTimeout(pending.maxWait);
  pendingEdits.delete(id);
}

function forgetDraft(id) {
  if (id == null) {
    for (const key of pendingEdits.keys()) discardEdit(key);
    captureBuffer.clear();
    pendingWrites.clear();
  } else {
    discardEdit(id);
    captureBuffer.delete(id);
    pendingWrites.delete(id);
  }
  window.typoGuardStatus?.forget(id);
}

function canCapture(record) {
  return (!window.typoGuardSettings || window.typoGuardSettings.isEnabledForSite()) &&
    (!window.typoGuardSafety || !window.typoGuardSafety.isSensitiveField(record.element));
}

function scheduleDebouncedCapture(record) {
  const { id, element, type, pageUrl } = record;
  if (pageUrl !== location.href ||
      !window.typoGuardDiscovery.isEditorAllowed(element)) {
    discardEdit(id);
    window.typoGuardStatus?.refresh();
    return;
  }
  // Snapshot on edit, not on timeout. Frameworks often remove or empty the
  // field before the debounce expires. Keep the last non-empty version.
  const text = type === 'textarea' ? element.value : element.innerText;
  const previous = pendingEdits.get(id);
  if (!text.trim()) {
    performCapture(record);
    return;
  }
  if (previous && previous.text.length > text.length * 2 && previous.text.length - text.length >= 50) {
    performCapture(record);
  }

  let pending = pendingEdits.get(id);
  if (!pending) {
    pending = { maxWait: setTimeout(() => performCapture(record), CAPTURE_CONFIG.maxWaitMs) };
    pendingEdits.set(id, pending);
  }
  pending.copyOnly = !!record.ambiguous;
  pending.text = text;
  pending.timestamp = Date.now();
  clearTimeout(pending.idle);
  pending.idle = setTimeout(() => performCapture(record), CAPTURE_CONFIG.debounceMs);
  window.typoGuardStatus?.set(record, 'pending');
}

function performCapture(record) {
  const { id, type, pageUrl } = record;
  const pending = pendingEdits.get(id);
  if (!pending) return;
  discardEdit(id);
  if (!canCapture(record)) {
    window.typoGuardStatus?.forget(id);
    return;
  }
  const sequence = (captureSequence.get(id) || 0) + 1;
  captureSequence.set(id, sequence);
  const entry = { text: pending.text, timestamp: pending.timestamp, sequence, pageUrl, editorType: type };
  if (pending.copyOnly) entry.copyOnly = true;
  // Only standalone capture fixtures need an in-memory history. Do not
  // retain another plaintext copy of previous drafts on the site's tab.
  if (!window.typoGuardStorage) {
    const buffer = captureBuffer.get(id) || [];
    const prior = buffer.at(-1);
    if (prior?.text === entry.text && prior.copyOnly === entry.copyOnly) return;
    buffer.push(entry);
    let size = buffer.reduce((sum, item) => sum + item.text.length, 0);
    while (buffer.length > 1 && (buffer.length > CAPTURE_CONFIG.maxCapturesPerEditor ||
      size > CAPTURE_CONFIG.maxBufferChars)) {
      size -= buffer.shift().text.length;
    }
    captureBuffer.set(id, buffer);
    return;
  }
  // Another tab may have saved a newer version or this edit may have
  // expired. Only the worker can decide if the text is a duplicate.
  function finish(saved) {
    if (pendingWrites.get(id) !== write || pendingEdits.has(id) || !canCapture(record)) return;
    window.typoGuardStatus?.set(record, saved ? 'saved' : 'failed', saved ? Date.now() : undefined);
    if (!saved && document.activeElement === record.element &&
        (!window.typoGuardStatus || window.typoGuardSettings?.getSettings().showStatus === false)) {
      window.typoGuardRecoveryBanner?.showToast('koggguard could not save this draft. Copy your text before leaving.');
    }
  }
  const write = window.typoGuardStorage.saveCapture(id, entry).then(finish, () => finish(false)).finally(() => {
    if (pendingWrites.get(id) === write) pendingWrites.delete(id);
  });
  pendingWrites.set(id, write);
}

function flushPendingEdits() {
  for (const id of pendingEdits.keys()) {
    const record = editorListeners.get(id)?.record;
    if (record) performCapture(record);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingEdits();
});
window.addEventListener('pagehide', flushPendingEdits);

window.typoGuardCaptureEngine = {
  initEditorCapture(record) {
    const { id, element } = record;
    if (editorListeners.has(id)) return;
    // A nested control's bubbling event must not snapshot the outer host.
    const edit = event => { if (event.target === element) scheduleDebouncedCapture(record); };
    const flush = event => { if (event.target === element) performCapture(record); };
    element.addEventListener('input', edit);
    // A native change can arrive on blur long after an edit, including
    // after the user cleared drafts or resumed from a pause. Only flush
    // an input snapshot already taken while this field was eligible.
    element.addEventListener('change', flush);
    element.addEventListener('blur', flush);
    editorListeners.set(id, { record, edit, flush });
  },

  destroyEditorCapture(record) {
    const { id, element } = record;
    const handlers = editorListeners.get(id);
    if (!handlers || handlers.record !== record) return;
    // Never sample a detached element. Only flush edits taken while eligible.
    performCapture(record);
    element.removeEventListener('input', handlers.edit);
    element.removeEventListener('change', handlers.flush);
    element.removeEventListener('blur', handlers.flush);
    editorListeners.delete(id);
  },

  getCapturesForEditor: (id) => captureBuffer.get(id) || [],
  forgetDraft,
  flush: performCapture,
  whenSaved: (id) => pendingWrites.get(id),
  clearAllCaptures() {
    forgetDraft(null);
    return window.typoGuardStorage?.clearAllData();
  },
};
