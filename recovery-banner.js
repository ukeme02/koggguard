// Inline recovery offers contain no draft text. A web page must not be able
// to click a restore control by script or request another editor's draft.
(() => {
  let offer = null;
  let toast;
  function surface(className, placement) {
    const host = document.createElement('div');
    host.className = className;
    host.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important;left:50%!important;transform:translateX(-50%)!important;' +
      placement + ':16px!important;display:block!important;width:max-content!important;max-width:calc(100vw - 32px)!important;' +
      (className === 'tg-toast' ? 'pointer-events:none!important;' : '');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        section{font:14px/1.45 -apple-system,"Segoe UI",system-ui,sans-serif;color:#102f2c;
          background:linear-gradient(115deg,#ebfff7f7,#fffdf7eb 52%,#e3f3fdeb);
          border:1px solid #ffffffed;border-radius:23px;padding:13px 15px;
          box-shadow:0 0 0 1px #103f3829,inset 0 1px 2px white,0 12px 26px -10px #082d264d;
          backdrop-filter:blur(23px) saturate(155%);display:flex;flex-wrap:wrap;align-items:center;
          justify-content:center;gap:11px;overflow-wrap:anywhere;animation:arrive .32s cubic-bezier(.2,1.2,.32,1)}
        strong{display:block;font-size:15px;letter-spacing:-.18px}
        small{font-size:12px;color:#425e59;font-variant-numeric:tabular-nums}
        svg{width:29px;height:32px;filter:drop-shadow(0 3px 3px #0d52462b)}
        div{margin-right:7px}
        button{font:600 14px/1.4 -apple-system,"Segoe UI",system-ui,sans-serif;cursor:pointer;
          border:1px solid #0a554a;padding:9px 16px;border-radius:15px;
          background:linear-gradient(125deg,#106c60,#005346);color:white;
          box-shadow:inset 0 1px 1px #ffffff66,0 4px 9px #09534724;
          transition:transform .24s cubic-bezier(.21,1.25,.32,1),background-color .22s}
        button:hover{background:#064d41;transform:translateY(-1px)}
        button+button{background:#fffa;color:#075446;border-color:#22645633;padding-inline:12px}
        button+button:hover{background:white}
        button:active{transform:scale(.96)}
        button:focus-visible{outline:3px solid #127766;outline-offset:3px}
        @keyframes arrive{from{transform:translateY(-7px) scale(.97)}to{transform:none}}
        @media(max-width:550px){div{flex:1 1 calc(100% - 61px);margin:0}button{flex:1}}
        @media(prefers-reduced-motion:reduce){section,button{animation:none;transition:none;transform:none!important}}
        @media(prefers-reduced-transparency:reduce){
          section{background:linear-gradient(125deg,#effcf5,#fffefb 56%,#eef8ff);backdrop-filter:none}
          button+button{background:white}}
        @media(forced-colors:active){section,button{border:1px solid CanvasText}}
      </style>
      <section role="status"></section>`;
    // Keep recovery UI out of editable bodies and the page's writing.
    document.documentElement.append(host);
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
      <svg aria-hidden="true" viewBox="0 0 40 44">
        <path fill="#12604d" d="M20 1Q30 6 39 6v13Q39 33 20 43Q1 33 1 19V6Q10 6 20 1Z"/>
        <path fill="#fffaf0" d="M19 9v10a3 3 0 1 0 2 0V9l9 15-5 6H15l-5-6Z"/>
        <path stroke="#fffaf0" stroke-width="2" stroke-linecap="round" d="M16.5 33h7"/>
      </svg>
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
