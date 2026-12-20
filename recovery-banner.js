// Inline recovery offers contain no draft text. A web page must not be able
// to click a restore control by script or request another editor's draft.
(() => {
  let offer = null;
  let toast;
  function surface(className, placement) {
    const host = document.createElement('div');
    host.className = className;
    host.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important;left:50%!important;transform:translateX(-50%)!important;' +
      placement + ':16px!important;width:max-content!important;max-width:calc(100vw - 32px)!important';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        section{font:14px/1.45 system-ui,sans-serif;color:#132d27;background:#fffef8;
          border:1px solid #c4d4ce;border-radius:14px;padding:14px 16px;
          box-shadow:0 8px 32px #0b342432;display:flex;flex-wrap:wrap;align-items:center;gap:12px}
        strong{display:block}small{font-size:12px;color:#51685f}
        button{font:600 14px system-ui;cursor:pointer;border:none;padding:9px 14px;
          background:#12604d;color:white;border-radius:8px}
        button:hover{background:#0b4739}
        button+button{background:transparent;color:#12604d;padding-inline:4px}
        button+button:hover{background:#e6f2ec}
      </style>
      <section role="status"></section>`;
    document.body.append(host);
    return { host, panel: root.querySelector('section') };
  }

  function showToast(message) {
    toast?.remove();
    const { host, panel } = surface('tg-toast', 'bottom');
    toast = host;
    panel.textContent = message;
    setTimeout(() => host.remove(), 6000);
  }

  function dismiss(id) {
    if (!offer || (id != null && offer.record.id !== id)) return;
    offer.host.remove();
    offer = null;
    document.removeEventListener('keydown', shortcut, true);
  }

  function detectTextLoss(record, lastText) {
    if (!lastText?.trim()) return false;
    const current = record.type === 'textarea' ? record.element.value : record.element.innerText;
    return !current.trim() || (lastText.length - current.length > 100 && current.length < lastText.length / 2);
  }

  async function triggerQuickRestore() {
    if (!offer?.host.isConnected || offer.busy) return;
    const active = offer;
    active.busy = true;
    const { record } = active;
    try {
      // Recheck the worker. This version may have expired, been deleted,
      // or been superseded in another tab while the banner remained open.
      const captures = await window.typoGuardStorage.getRecoveryCandidates([record.id]);
      if (offer !== active || !active.host.isConnected) return;
      const entry = captures[record.id]?.at(-1);
      if (!entry || entry.timestamp !== active.timestamp || entry.sequence !== active.sequence) {
        dismiss();
        showToast('That draft is no longer current. Open History to check available versions.');
        return;
      }
      const request = { editorId: record.id, pageUrl: entry.pageUrl, editorType: entry.editorType, text: entry.text };
      let result = await window.typoGuardRestore(request);
      if (result.needsConfirmation) {
        if (offer !== active || !window.confirm('Replace the text currently in this field with the saved draft?')) return;
        result = await window.typoGuardRestore({ ...request, allowOverwrite: true });
      }
      if (offer === active) dismiss();
      if (!result.success) showToast(result.error);
      else {
        record.element.focus();
        showToast('Draft restored by koggguard.');
      }
    } catch {
      if (offer === active) showToast('Could not check the draft. Try again or open History.');
    } finally {
      active.busy = false;
    }
  }

  function shortcut(event) {
    if (!event.isTrusted || event.repeat || event.isComposing) return;
    if (event.key === 'Escape') return dismiss();
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyR') {
      event.preventDefault();
      triggerQuickRestore();
    }
  }

  function showRecoveryBanner(record, entry) {
    if (offer?.host.isConnected) return;
    const { host, panel } = surface('tg-recovery-banner', 'top');
    offer = { host, record, timestamp: entry.timestamp, sequence: entry.sequence };
    panel.innerHTML = `
      <div><strong>koggguard found a saved draft</strong><small></small></div>
      <button type="button" aria-keyshortcuts="Alt+Shift+R">Restore</button>
      <button type="button">Dismiss</button>`;
    panel.querySelector('small').textContent = new Date(entry.timestamp).toLocaleString() + ' · Alt + Shift + R';
    const [restore, cancel] = panel.querySelectorAll('button');
    restore.addEventListener('click', (event) => { if (event.isTrusted) triggerQuickRestore(); });
    cancel.addEventListener('click', () => dismiss());
    document.addEventListener('keydown', shortcut, true);
  }

  function checkTextLoss(records, captures) {
    const discovery = window.typoGuardDiscovery;
    for (const record of records) {
      const latest = captures[record.id]?.at(-1);
      if (!latest || latest.copyOnly || record.ambiguous || latest.pageUrl !== location.href || latest.editorType !== record.type ||
          discovery.getEditorById(record.id) !== record || !discovery.isEditorAllowed(record.element)) continue;
      if (detectTextLoss(record, latest.text)) {
        showRecoveryBanner(record, latest);
        break;
      }
    }
  }

  window.typoGuardRecoveryBanner = {
    checkTextLoss, detectTextLoss, dismiss, showToast, triggerQuickRestore,
    isBannerVisible: () => !!offer?.host.isConnected,
  };
})();
