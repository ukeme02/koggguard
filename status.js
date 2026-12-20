// One non-interactive badge for the focused field. No draft content, editor
// identifier, URL or site preference is written to the webpage's DOM.
(() => {
  const settings = window.typoGuardSettings;
  const discovery = window.typoGuardDiscovery;
  let states = new WeakMap();
  let host, panel, label, field;
  let frame = 0;
  const resize = new ResizeObserver(schedulePosition);

  function hide() {
    resize.disconnect();
    host?.remove();
    field = null;
  }

  function position() {
    frame = 0;
    if (!field) return;
    if (!field.isConnected || field !== document.activeElement) return hide();
    const rect = field.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const visible = rect.width > 0 && rect.height > 0 && rect.bottom > 0 &&
      rect.top < height && rect.right > 0 && rect.left < width;
    host.style.setProperty('visibility', visible ? 'visible' : 'hidden', 'important');
    if (!visible) return;
    const edge = 6;
    const after = rect.bottom + edge;
    const above = rect.top - host.offsetHeight - edge;
    const top = after + host.offsetHeight <= height - edge ? after : Math.max(edge, above);
    const right = Math.max(edge, Math.min(width - rect.right, width - host.offsetWidth - edge));
    host.style.setProperty('top', Math.round(top) + 'px', 'important');
    host.style.setProperty('right', Math.round(right) + 'px', 'important');
  }

  function schedulePosition() {
    if (field && !frame) frame = requestAnimationFrame(position);
  }

  function createBadge() {
    host = document.createElement('div');
    host.className = 'tg-field-status';
    host.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483646!important;' +
      'display:block!important;pointer-events:none!important;user-select:none!important;' +
      'visibility:hidden!important;width:236px!important;max-width:calc(100vw - 12px)!important';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      div{width:max-content;max-width:100%;box-sizing:border-box;margin-left:auto;
        padding:4px 10px;display:flex;gap:6px;align-items:center;border:1px solid #cddfd7;
        border-radius:16px;background:#f8fcf9;color:#125743;box-shadow:0 2px 8px #132d2714;
        font:500 12px/1.35 system-ui,sans-serif;letter-spacing:normal;font-variant-numeric:tabular-nums}
      div::before{content:"";width:7px;height:7px;flex:none;border-radius:50%;background:currentColor}
      .ready::before{background:transparent;box-shadow:inset 0 0 0 1.5px}
      .pending{background:#fffaf0;color:#865006;border-color:#ecd6af}
      .failed{background:#fff5f3;color:#a72f22;border-color:#e9b9b0}
      .paused,.excluded,.unsupported,.locked{background:#f8f9fb;color:#525c69;border-color:#dce1e8}
      @media(forced-colors:active){div{border:1px solid CanvasText}}
    `;
    panel = document.createElement('div');
    panel.setAttribute('role', 'status');
    panel.setAttribute('aria-atomic', 'true');
    label = document.createElement('span');
    panel.append(label);
    root.append(style, panel);
  }

  function refresh() {
    const active = document.activeElement;
    if (!settings.getSettings().showStatus || document.hidden || !(active instanceof HTMLElement) ||
        !(active.matches('textarea, [role="textbox" i]') || active.isContentEditable ||
          (active instanceof HTMLInputElement && ['text', 'search', 'url'].includes(active.type))) ||
        (active instanceof HTMLInputElement && active.type === 'password')) return hide();

    let kind = settings.statusForSite();
    const record = discovery.getEditorRegistry().get(active);
    const state = record && states.get(record);
    if (kind === 'ready') {
      if (record && discovery.isEditorAllowed(active)) kind = state?.kind || 'ready';
      else kind = window.typoGuardSafety?.isSensitiveField(active) ? 'excluded' : 'unsupported';
    }
    const labels = {
      ready: 'Ready', pending: 'Saving…', failed: 'Save failed · Copy your text',
      excluded: 'Excluded', paused: 'Paused', locked: 'Vault locked', unsupported: 'Unsupported field',
    };
    let message = labels[kind];
    if (kind === 'saved') {
      const time = new Date(state.at).toLocaleTimeString([], {
        hour: 'numeric', minute: '2-digit', second: '2-digit',
      });
      message = 'Saved ' + time + (record.ambiguous ? ' · Copy only' : '');
    }

    if (!host) createBadge();
    if (active !== field) {
      resize.disconnect();
      field = active;
      resize.observe(active);
    }
    panel.className = kind;
    const text = 'koggguard · ' + message;
    if (label.textContent !== text) label.textContent = text;
    // Appending to <body> could include the badge in an editable document.
    if (!host.isConnected) document.documentElement.append(host);
    schedulePosition();
  }

  function set(record, kind, at) {
    if (discovery.getEditorById(record.id) !== record) return;
    const previous = states.get(record);
    if (previous?.kind === kind && previous.at === at) return;
    states.set(record, { kind, at });
    if (record.element === document.activeElement) refresh();
  }

  function forget(id) {
    if (id == null) states = new WeakMap();
    else states.delete(discovery.getEditorById(id));
    refresh();
  }

  function start() {
    document.addEventListener('focusin', refresh, true);
    document.addEventListener('focusout', hide, true);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('resize', schedulePosition, { passive: true });
    window.addEventListener('scroll', schedulePosition, { passive: true, capture: true });
    refresh();
  }
  window.typoGuardStatus = { start, set, forget, refresh };
})();
