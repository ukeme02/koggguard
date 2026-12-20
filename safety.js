/**
 * koggguard — sensitive-field detection. Inspect field metadata only.
 * Never inspect a draft to decide whether to save it.
 */

const SENSITIVE_ATTRIBUTES = [
  'name', 'id', 'placeholder', 'aria-placeholder', 'data-placeholder',
  'aria-label', 'title'
];

// Split identifiers before matching short words. A substring test for "pin"
// silently disabled ordinary editors named "shipping" or "typing".
function tgSafetyWords(value) {
  return (value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');
}

function tgSensitiveHint(hint) {
  if (!hint) return false;
  const words = tgSafetyWords(hint);
  return /pass ?(word|wd|phrase|code|key)|secret|token|credential|mnemonic/.test(words) ||
    /(api|private|access|security) ?key|recovery ?(code|phrase|key)|seed ?phrase/.test(words) ||
    /authenticat|two ?factor|one ?time ?(code|pin)|(verification|security) ?code/.test(words) ||
    /social ?security|postal ?code|street ?address|bank ?account|(account|routing) ?number/.test(words) ||
    /(credit|debit) ?card|card ?(number|holder|expiry)|\bcc ?(num(ber)?|exp(iry)?|csc|name)\b/.test(words) ||
    /\b(pass|pwd|pin|auth|otp|ssn|cvv|cvc|csc|iban|2fa|mfa)\d*\b/.test(words);
}

// Read only static label text. A wrapping label can include the editor and
// other form controls, whose contents must never become part of this check.
function tgSensitiveLabel(label) {
  if (!label || label.closest('textarea, input, select, [contenteditable]')) return false;
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  let text = '';
  let node;
  while (text.length < 256 && (node = walker.nextNode())) {
    if (!node.parentElement.closest('textarea, input, select, [contenteditable], script, style')) {
      text += ' ' + node.data.slice(0, 256 - text.length);
    }
  }
  return tgSensitiveHint(text);
}

function tgSensitiveForm(form) {
  if (!form) return false;
  for (const attr of ['id', 'name', 'action', 'aria-label']) {
    const words = tgSafetyWords(form.getAttribute(attr));
    if (/\b(log ?in|sign ?in|sign ?up|auth|authentication|payment|checkout|check out|billing)\b/.test(words) ||
        tgSensitiveHint(words)) return true;
  }
  // form.elements includes controls outside the form with a matching form=.
  const sensitiveControl = 'input[type="password" i], [autocomplete~="current-password" i], ' +
    '[autocomplete~="new-password" i], [autocomplete~="one-time-code" i], ' +
    '[autocomplete*="cc-" i]';
  return Array.from(form.elements).some((control) => control.matches(sensitiveControl));
}

function tgSensitiveMetadata(element) {
  if (/^(password|email|tel)$/i.test(element.getAttribute('type') || '')) return true;

  // HTML autocomplete is a space-separated token list, optionally prefixed
  // with a section name and/or shipping/billing grouping.
  const autocomplete = (element.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/);
  if (autocomplete.some((token) =>
    /^(current-password|new-password|one-time-code|username|email|tel|street-address|postal-code|social-security-number|bday|webauthn)$/.test(token) ||
    /^(cc-|transaction-|address-|tel-|bday-)/.test(token))) return true;

  if (SENSITIVE_ATTRIBUTES.some((attr) => tgSensitiveHint(element.getAttribute(attr)))) return true;

  const labels = element.labels || [element.closest('label')];
  for (const label of labels) {
    if (tgSensitiveLabel(label)) return true;
  }
  const labelIds = element.getAttribute('aria-labelledby');
  if (labelIds && labelIds.trim().split(/\s+/).some((id) =>
    tgSensitiveLabel(document.getElementById(id)))) return true;

  const mask = window.getComputedStyle(element).getPropertyValue('-webkit-text-security');
  return !!mask && mask !== 'none';
}

function isSensitiveField(element) {
  if (!(element instanceof Element)) return false;
  const ignore = '[data-typoguard-ignore], [data-koggguard-ignore]';
  if (element.closest(ignore) || tgSensitiveMetadata(element)) return true;

  const wrapper = element.parentElement?.closest('[role="textbox" i]');
  if (wrapper && tgSensitiveMetadata(wrapper)) return true;

  // An editing host includes nested editable text in its own snapshot.
  // Blocking only the child would still save that text through the parent.
  if (element.hasAttribute('contenteditable')) {
    if (element.querySelector(ignore)) return true;
    for (const child of element.querySelectorAll(
      '[contenteditable], [role="textbox" i], input, textarea, [autocomplete], [aria-label], [aria-labelledby]')) {
      if (tgSensitiveMetadata(child)) return true;
    }
  }

  const enclosing = element.closest('form');
  if (tgSensitiveForm(enclosing)) return true;
  return element.form instanceof HTMLFormElement && element.form !== enclosing &&
    tgSensitiveForm(element.form);
}

window.typoGuardSafety = { isSensitiveField, SENSITIVE_ATTRIBUTES };
