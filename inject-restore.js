// All recovery actions must resolve the same exact registered, eligible field.
(() => {
  const fail = (error) => ({ success: false, error });
  const stale = () => fail('This editor changed. Compare the draft again.');
  const normalize = (text) => text.replace(/\r\n?/g, '\n');
  const read = (el) => normalize(el instanceof HTMLTextAreaElement ? el.value : el.innerText);
  const token = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
  let comparison, undo, cleanup;

  // These snapshots are local to this tab's isolated world. Never store the
  // field contents in the DOM, extension settings, or a background clipboard.
  function forget() {
    clearTimeout(cleanup);
    comparison = undo = null;
  }

  function expire() {
    clearTimeout(cleanup);
    cleanup = setTimeout(forget, 120000);
  }
  window.addEventListener('pagehide', forget);
  window.typoGuardSettings?.onChange(forget);
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.tg_cleared) forget();
  });
  document.addEventListener('input', (event) => {
    if (undo?.record.element === event.target) undo = null;
    if (comparison?.record.element === event.target) comparison = null;
  }, true);

  function compare(record) {
    const { element, type } = record;
    let caret = null;
    let hasSelection = false;
    if (type === 'textarea') {
      caret = element.selectionEnd;
      hasSelection = element.selectionStart !== element.selectionEnd;
    } else {
      const selection = window.getSelection();
      if (selection?.rangeCount === 1) {
        const range = selection.getRangeAt(0);
        if (element.contains(range.commonAncestorContainer)) {
          caret = range.cloneRange();
          hasSelection = !caret.collapsed;
          caret.collapse(false);
        }
      }
    }
    const currentText = read(element);
    comparison = {
      id: token(), record, currentText, caret,
      shape: type === 'contenteditable' ? element.cloneNode(true) : null,
    };
    expire();
    return { success: true, comparisonId: comparison.id, currentText, canInsert: caret !== null, hasSelection };
  }

  function dispatch(element, inputType) {
    element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType }));
    if (element instanceof HTMLTextAreaElement) element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Restore only this operation, and only while its exact output is still
  // present. A framework remount or any further edit invalidates the undo.
  // Controlled editors may revert a change during the next framework render.
  // Recheck after that turn before reporting a successful insertion or undo.
  async function kept(record, expected) {
    await new Promise(resolve => setTimeout(resolve, 35));
    const discovery = window.typoGuardDiscovery;
    return record.pageUrl === location.href && discovery.getEditorById(record.id) === record &&
      discovery.isEditorAllowed(record.element) && read(record.element) === expected;
  }

  async function undoChange(record, id) {
    const previous = undo;
    const { element } = record;
    if (!previous || previous.id !== id || previous.record !== record ||
        read(element) !== previous.after ||
        (previous.shape && !element.isEqualNode(previous.shape)) ||
        !previous.revert()) {
      return fail('Undo is unavailable because the editor changed or the undo period ended.');
    }
    forget();
    dispatch(element, 'historyUndo');
    return await kept(record, previous.before)
      ? { success: true }
      : fail('The page did not keep the undo. Check your text.');
  }

  // Use the native setter so framework-controlled fields see the input event.
  function writePlain(element, value, start, end = start, direction = 'none') {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(element, value);
    element.setSelectionRange(start, end, direction);
  }

  // Selected text is never replaced. Insert after it. Paragraph spacing is
  // optional and never strips existing newlines from the surrounding text.
  function spaced(text, left, right, breaks) {
    const width = breaks === 2 ? 2 : breaks === 1 ? 1 : 0;
    const pad = (context, existing) => context ? '\n'.repeat(Math.max(0, width - existing)) : '';
    return pad(left, left.length - left.replace(/\n+$/, '').length) +
      text + pad(right, right.match(/^\n*/)[0].length);
  }

  function changePlain(element, before, text, insertion, breaks) {
    const { selectionStart, selectionEnd, selectionDirection } = element;
    const position = insertion ? insertion.caret : 0;
    const left = before.slice(0, position);
    const right = insertion ? before.slice(position) : '';
    const passage = insertion ? spaced(text, left, right, breaks) : text;
    const after = left + passage + right;
    if (element.maxLength >= 0 && after.length > element.maxLength) return null;
    writePlain(element, after, position + passage.length);
    return {
      after,
      revert() {
        writePlain(element, before, selectionStart, selectionEnd, selectionDirection);
        return true;
      },
    };
  }

  function insertEditable(element, text, range, breaks) {
    const { startContainer: node, startOffset: offset } = range;
    const parent = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (!element.contains(node) || !parent?.isContentEditable || parent.closest('[contenteditable="false"]')) {
      return null;
    }
    const left = node.nodeType === Node.TEXT_NODE ? node.data.slice(0, offset) : '';
    const right = node.nodeType === Node.TEXT_NODE ? node.data.slice(offset) : '';
    const passage = spaced(text, left, right, breaks);
    const fragment = document.createDocumentFragment();
    for (const [index, line] of passage.split('\n').entries()) {
      if (index) fragment.append(document.createElement('br'));
      if (line) fragment.append(document.createTextNode(line));
    }
    const inserted = Array.from(fragment.childNodes);
    range.insertNode(fragment);
    range.setStartAfter(inserted.at(-1));
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return {
      after: read(element),
      revert() {
        if (inserted.some(child => !element.contains(child))) return false;
        for (const child of inserted) child.remove();
        return true;
      },
    };
  }

  function replaceEditable(element, text) {
    // Whole-field recovery is plain text. Avoid destroying embedded content or
    // restoring active markup. Retain original simple nodes for a safe undo.
    if (element.querySelector(':not(br, div, span, p, b, strong, em, i, u, s, code, pre, blockquote, ul, ol, li), [contenteditable="false"]')) {
      return null;
    }
    const original = Array.from(element.childNodes);
    const copies = original.map(node => node.cloneNode(true));
    element.innerText = text;
    return {
      after: text,
      revert() {
        if (original.some((node, i) => node.parentNode || !node.isEqualNode(copies[i]))) return false;
        element.replaceChildren(...original);
        return true;
      },
    };
  }

  async function restore(request) {
    const { action, editorId, pageUrl, editorType } = request;
    if (!editorId || pageUrl !== location.href) return fail('Open the original page or use Copy text.');
    const discovery = window.typoGuardDiscovery;
    discovery.refreshEditors();
    const record = discovery.getEditorById(editorId);
    if (!record || record.ambiguous || record.pageUrl !== pageUrl || record.type !== editorType ||
        !discovery.isEditorAllowed(record.element)) {
      return fail('The original field is unavailable. Use Copy text.');
    }
    if (action === 'typoguard-compare') return compare(record);
    if (action === 'typoguard-undo') return undoChange(record, request.undoId);
    if (typeof request.text !== 'string' || !request.text) return fail('No saved text selected.');

    const { element } = record;
    const plain = editorType === 'textarea';
    const before = read(element);
    const text = normalize(request.text);
    const insertion = action === 'typoguard-insert' ? comparison : null;
    if (action === 'typoguard-insert') {
      if (!insertion || insertion.id !== request.comparisonId || insertion.record !== record ||
          insertion.caret === null || insertion.currentText !== before ||
          (insertion.shape && !element.isEqualNode(insertion.shape))) return stale();
    } else {
      if (before === text) return { success: true, editorId };
      if (request.allowOverwrite !== true &&
          (before.trim() || (!plain && element.querySelector('img,video,iframe,canvas,[contenteditable="false"]')))) {
        return { success: false, needsConfirmation: true };
      }
    }

    window.typoGuardCaptureEngine.flush(record);
    const change = plain
      ? changePlain(element, before, text, insertion, request.breaks)
      : insertion ? insertEditable(element, text, insertion.caret, request.breaks) : replaceEditable(element, text);
    if (!change) return fail('This field cannot safely accept the text. Use Copy text.');
    if (read(element) !== change.after) {
      // If this host collapses whitespace, keep the user's previous contents
      // intact instead of dispatching a partially rendered replacement.
      change.revert();
      return fail('This field changes the text layout. Use Copy text.');
    }
    forget();
    const shape = plain ? null : element.cloneNode(true);
    dispatch(element, insertion ? 'insertText' : 'insertReplacementText');
    if (!await kept(record, change.after)) {
      return fail('This editor did not keep the text. Use Copy text.');
    }
    if (shape && !element.isEqualNode(shape)) return { success: true, editorId };
    undo = { id: token(), record, before, shape, ...change };
    expire();
    return { success: true, editorId, undoId: undo.id };
  }

  window.typoGuardRestore = async (request) => {
    try { return await restore(request); }
    catch { return fail('Restore failed. Use Copy text.'); }
  };

  const actions = new Set(['typoguard-restore', 'typoguard-compare', 'typoguard-insert', 'typoguard-undo']);
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!actions.has(request?.action) || sender.id !== chrome.runtime.id) return;
    window.typoGuardRestore(request).then(result => {
      if (result.success && request.action !== 'typoguard-compare') {
        window.typoGuardRecoveryBanner?.dismiss(request.editorId);
      }
      sendResponse(result);
    });
    return true;
  });
})();
